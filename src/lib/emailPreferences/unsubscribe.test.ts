import { describe, expect, it, vi } from "vitest";
import { signUnsubscribeToken } from "@/lib/email/unsubscribe";
import { unsubscribeWithToken, type UnsubscribeDeps } from "./unsubscribe";

const SECRET = "c".repeat(64);
const USER = "00000000-0000-4000-8000-000000000707";
const NOW = new Date("2026-12-03T12:00:00Z");
const TOKEN = signUnsubscribeToken(
  { userId: USER, category: "assignment_reminders" },
  { secret: SECRET, now: NOW },
);

function deps(overrides: Partial<UnsubscribeDeps> = {}) {
  const switchOff = vi.fn<UnsubscribeDeps["switchOff"]>(async () => {});
  const allow = vi.fn<UnsubscribeDeps["allow"]>(async () => ({ ok: true }));
  return { deps: { secret: SECRET, now: NOW, allow, switchOff, ...overrides }, switchOff, allow };
}

describe("unsubscribeWithToken (#707)", () => {
  it("switches the token's category off for the token's account", async () => {
    const { deps: d, switchOff } = deps();
    expect(await unsubscribeWithToken(TOKEN, d)).toEqual({
      status: "done",
      category: "assignment_reminders",
    });
    expect(switchOff).toHaveBeenCalledWith(USER, "assignment_reminders");
  });

  it("counts the attempt before it looks at the token", async () => {
    const { deps: d, switchOff } = deps({
      allow: async () => ({ ok: false, reason: "rate_limited" }),
    });
    expect(await unsubscribeWithToken("not-even-a-token", d)).toEqual({ status: "rate_limited" });
    expect(await unsubscribeWithToken(TOKEN, d)).toEqual({ status: "rate_limited" });
    expect(switchOff).not.toHaveBeenCalled();
  });

  it("refuses a tampered or missing token and writes nothing", async () => {
    const { deps: d, switchOff } = deps();
    for (const bad of [null, "", `${TOKEN}x`, TOKEN.replace("v1.", "v2.")]) {
      expect(await unsubscribeWithToken(bad, d)).toEqual({ status: "invalid" });
    }
    expect(switchOff).not.toHaveBeenCalled();
  });

  it("fails closed with no secret on the deployment", async () => {
    const { deps: d, switchOff } = deps({ secret: null });
    expect(await unsubscribeWithToken(TOKEN, d)).toEqual({ status: "invalid" });
    expect(switchOff).not.toHaveBeenCalled();
  });

  it("answers unavailable when the write fails, and logs no token or account", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const { deps: d } = deps({
      switchOff: async () => {
        throw new Error(`set_email_preference: 08006 ${USER}`);
      },
    });
    expect(await unsubscribeWithToken(TOKEN, d)).toEqual({ status: "unavailable" });
    const lines = JSON.stringify(logged.mock.calls);
    expect(lines).not.toContain(USER);
    expect(lines).not.toContain(TOKEN);
    logged.mockRestore();
  });
});
