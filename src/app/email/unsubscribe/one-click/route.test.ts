import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { signUnsubscribeToken } from "@/lib/email/unsubscribe";

/**
 * RFC 8058 one-click: a mail client posts `List-Unsubscribe=One-Click` with no session and no
 * cookies. What is pinned here: that post works on the token alone, writes through the service
 * role's `set_email_preference` only, a GET changes nothing, and a bad token writes nothing.
 */

const SECRET = "d".repeat(64);
const USER = "00000000-0000-4000-8000-000000000707";
const TOKEN = signUnsubscribeToken(
  { userId: USER, category: "assignment_reminders" },
  { secret: SECRET, now: new Date() },
);

const serviceRpc = vi.fn<(...args: unknown[]) => Promise<{ data: null; error: unknown }>>(
  async () => ({ data: null, error: null }),
);
vi.mock("@/lib/supabase/service", () => ({
  createSupabaseServiceClient: () => ({ rpc: serviceRpc }),
}));
// The session client must never be needed.
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: () => {
    throw new Error("no session client on the one-click route");
  },
}));

const { GET, POST } = await import("./route");

function oneClick(token: string | null, init: { headers?: Record<string, string> } = {}) {
  const url = new URL("https://learnursing.app/email/unsubscribe/one-click");
  if (token !== null) url.searchParams.set("t", token);
  return new NextRequest(url, {
    method: "POST",
    body: "List-Unsubscribe=One-Click",
    headers: { "content-type": "application/x-www-form-urlencoded", ...init.headers },
  });
}

beforeEach(() => {
  serviceRpc.mockClear();
  vi.stubEnv("EMAIL_UNSUBSCRIBE_SECRET", SECRET);
});

describe("POST /email/unsubscribe/one-click (#707)", () => {
  it("unsubscribes without a session, through the service role's one function", async () => {
    const response = await POST(oneClick(TOKEN));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("Unsubscribed.");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(serviceRpc).toHaveBeenCalledTimes(1);
    expect(serviceRpc).toHaveBeenCalledWith("set_email_preference", {
      p_profile_id: USER,
      p_category: "assignment_reminders",
      p_enabled: false,
    });
  });

  it("refuses a tampered token and writes nothing", async () => {
    const response = await POST(oneClick(`${TOKEN.slice(0, -2)}xx`));
    expect(response.status).toBe(400);
    expect(serviceRpc).not.toHaveBeenCalled();
  });

  it("refuses a missing token", async () => {
    expect((await POST(oneClick(null))).status).toBe(400);
    expect(serviceRpc).not.toHaveBeenCalled();
  });

  it("fails closed when the secret is missing", async () => {
    vi.stubEnv("EMAIL_UNSUBSCRIBE_SECRET", "");
    expect((await POST(oneClick(TOKEN))).status).toBe(400);
    expect(serviceRpc).not.toHaveBeenCalled();
  });

  it("answers 503 when the database refuses", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    serviceRpc.mockResolvedValueOnce({ data: null, error: { code: "08006" } });
    expect((await POST(oneClick(TOKEN))).status).toBe(503);
    logged.mockRestore();
  });
});

describe("GET /email/unsubscribe/one-click (#707)", () => {
  it("changes nothing and sends the reader to the page that asks first", async () => {
    const response = await GET(
      new NextRequest(`https://learnursing.app/email/unsubscribe/one-click?t=${TOKEN}`),
    );
    expect(response.status).toBe(303);
    const location = new URL(response.headers.get("location")!);
    expect(location.pathname).toBe("/email/unsubscribe");
    expect(location.searchParams.get("t")).toBe(TOKEN);
    expect(serviceRpc).not.toHaveBeenCalled();
  });

  it("sends a bare GET to the page too", async () => {
    const response = await GET(
      new NextRequest("https://learnursing.app/email/unsubscribe/one-click"),
    );
    expect(new URL(response.headers.get("location")!).search).toBe("");
  });
});
