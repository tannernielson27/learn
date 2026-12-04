import { beforeEach, describe, expect, it, vi } from "vitest";
import { signUnsubscribeToken } from "@/lib/email/unsubscribe";

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
const serviceRpc = vi.fn<(...args: unknown[]) => Promise<{ data: null; error: unknown }>>(
  async () => ({ data: null, error: null }),
);
vi.mock("@/lib/supabase/service", () => ({
  createSupabaseServiceClient: () => ({ rpc: serviceRpc }),
}));

import { confirmUnsubscribe } from "./actions";

const SECRET = "f".repeat(64);
const USER = "00000000-0000-4000-8000-000000000707";

beforeEach(() => {
  serviceRpc.mockClear();
  vi.stubEnv("EMAIL_UNSUBSCRIBE_SECRET", SECRET);
});

describe("confirmUnsubscribe (#707)", () => {
  it("switches the category off with no session", async () => {
    const token = signUnsubscribeToken(
      { userId: USER, category: "assignment_reminders" },
      { secret: SECRET, now: new Date() },
    );
    expect(await confirmUnsubscribe(token)).toEqual({ status: "done" });
    expect(serviceRpc).toHaveBeenCalledWith("set_email_preference", {
      p_profile_id: USER,
      p_category: "assignment_reminders",
      p_enabled: false,
    });
  });

  it("answers invalid for a bad token and writes nothing", async () => {
    expect(await confirmUnsubscribe("v1.x.y")).toEqual({ status: "invalid" });
    expect(serviceRpc).not.toHaveBeenCalled();
  });
});
