import { describe, expect, it, vi } from "vitest";
import type { Viewer } from "@/lib/classes/viewer";
import type { AccountExportResult } from "./exportData";
import {
  ACCOUNT_EXPORT_MESSAGES,
  accountExportResponse,
  type AccountExportDeps,
} from "./exportRoute";

const USER = "c4a1e8b2-3f6d-4a90-8c71-5b2e9d0f6a34";
const NOW = new Date("2026-12-03T17:30:00Z");

const signedIn = (email = "sam@example.test"): Viewer => ({
  status: "signed_in",
  supabase: "client" as never,
  userId: USER,
  email,
  role: "student",
  displayName: "Sam",
});

const exported: AccountExportResult = {
  ok: true,
  data: {
    format: "learn.account.v1",
    exportedAt: NOW.toISOString(),
    kind: "account",
    account: { email: "sam@example.test", name: "Sam", role: "Student", createdAt: null },
  },
};

function deps(overrides: Partial<AccountExportDeps> = {}) {
  const all: AccountExportDeps = {
    viewer: vi.fn(async () => signedIn()),
    demoEmail: () => "demo@example.test",
    take: vi.fn(async () => "ok" as const),
    gather: vi.fn(async () => exported),
    now: () => NOW,
    ...overrides,
  };
  return all;
}

const request = (site: string | null = "same-origin") =>
  new Request("http://localhost/account/export", {
    headers: site === null ? {} : { "sec-fetch-site": site },
  });

async function refusal(response: Response, status: number, error: string) {
  expect(response.status).toBe(status);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.get("content-disposition")).toBeNull();
  expect(await response.json()).toEqual({ error });
}

describe("accountExportResponse", () => {
  it("downloads the signed-in person's data as one JSON file that is never cached", async () => {
    const given = deps();
    const response = await accountExportResponse(request(), given);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(response.headers.get("content-disposition")).toBe(
      'attachment; filename="learn-data-2026-12-03.json"',
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(JSON.parse(await response.text())).toEqual(exported.ok && exported.data);
    expect(given.take).toHaveBeenCalledWith(USER);
    expect(given.gather).toHaveBeenCalledWith(
      "client",
      { userId: USER, email: "sam@example.test", role: "student", displayName: "Sam" },
      NOW,
    );
  });

  it("allows a typed or bookmarked address, and a browser that sends no header", async () => {
    expect((await accountExportResponse(request("none"), deps())).status).toBe(200);
    expect((await accountExportResponse(request(null), deps())).status).toBe(200);
  });

  it("refuses a download started from another site before reading anything", async () => {
    const given = deps();
    await refusal(
      await accountExportResponse(request("cross-site"), given),
      403,
      ACCOUNT_EXPORT_MESSAGES.elsewhere,
    );
    expect(given.viewer).not.toHaveBeenCalled();
  });

  it("asks a visitor to sign in", async () => {
    const given = deps({ viewer: async () => ({ status: "signed_out" }) });
    await refusal(
      await accountExportResponse(request(), given),
      401,
      ACCOUNT_EXPORT_MESSAGES.signIn,
    );
    expect(given.take).not.toHaveBeenCalled();
  });

  it("refuses the shared demo account, whatever case its address is in", async () => {
    const given = deps({ viewer: async () => signedIn("Demo@Example.test") });
    await refusal(await accountExportResponse(request(), given), 403, ACCOUNT_EXPORT_MESSAGES.demo);
    expect(given.take).not.toHaveBeenCalled();
    expect(given.gather).not.toHaveBeenCalled();
  });

  it("lets anyone through when no demo account is set up", async () => {
    const given = deps({ demoEmail: () => null });
    expect((await accountExportResponse(request(), given)).status).toBe(200);
  });

  it("says when to come back after a download in the last ten minutes", async () => {
    const given = deps({ take: async () => "rate_limited" });
    const response = await accountExportResponse(request(), given);
    expect(response.headers.get("retry-after")).toBe("600");
    await refusal(response, 429, ACCOUNT_EXPORT_MESSAGES.tooSoon);
    expect(given.gather).not.toHaveBeenCalled();
  });

  it("refuses while the limiter cannot answer", async () => {
    const given = deps({ take: async () => "unavailable" });
    await refusal(
      await accountExportResponse(request(), given),
      503,
      ACCOUNT_EXPORT_MESSAGES.unavailable,
    );
    expect(given.gather).not.toHaveBeenCalled();
  });

  it("says so when the data could not be read", async () => {
    const given = deps({ gather: async () => ({ ok: false }) });
    await refusal(
      await accountExportResponse(request(), given),
      500,
      ACCOUNT_EXPORT_MESSAGES.failed,
    );
  });

  it("speaks plainly, without emoji", () => {
    for (const message of Object.values(ACCOUNT_EXPORT_MESSAGES)) {
      expect(message).not.toMatch(/\p{Extended_Pictographic}/u);
      expect(message).toMatch(/\.$/);
    }
  });
});
