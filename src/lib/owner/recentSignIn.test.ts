import { describe, expect, it } from "vitest";
import { RECENT_SIGN_IN_MS, isRecentSignIn, signedInAt } from "./recentSignIn";

const NOW = Date.UTC(2026, 11, 3, 12, 0, 0);
const seconds = (ms: number) => Math.floor(ms / 1000);

describe("signedInAt", () => {
  it("reads the latest authentication time from the amr entries, in milliseconds", () => {
    expect(
      signedInAt({
        amr: [
          { method: "password", timestamp: seconds(NOW - 60_000) },
          { method: "otp", timestamp: seconds(NOW - 5_000) },
        ],
      }),
    ).toBe(seconds(NOW - 5_000) * 1000);
  });

  it("answers null without amr timestamps: strings only, none, junk or no claims", () => {
    expect(signedInAt({ amr: ["password"] })).toBeNull();
    expect(signedInAt({})).toBeNull();
    expect(signedInAt({ amr: [{ method: "password" }] })).toBeNull();
    expect(signedInAt({ amr: [{ method: "otp", timestamp: "soon" }] })).toBeNull();
    expect(signedInAt({ amr: "password" })).toBeNull();
    expect(signedInAt(null)).toBeNull();
    expect(signedInAt(undefined)).toBeNull();
  });

  it("never reads iat, which a token refresh moves forward", () => {
    expect(signedInAt({ iat: seconds(NOW) })).toBeNull();
  });
});

describe("isRecentSignIn", () => {
  const at = (msAgo: number) => ({
    amr: [{ method: "password", timestamp: seconds(NOW - msAgo) }],
  });

  it("is a sign-in within the last 15 minutes", () => {
    expect(RECENT_SIGN_IN_MS).toBe(15 * 60 * 1000);
    expect(isRecentSignIn(at(0), NOW)).toBe(true);
    expect(isRecentSignIn(at(14 * 60 * 1000), NOW)).toBe(true);
    expect(isRecentSignIn(at(15 * 60 * 1000), NOW)).toBe(true);
  });

  it("is not an older one, or a session that cannot say when it signed in", () => {
    expect(isRecentSignIn(at(15 * 60 * 1000 + 1000), NOW)).toBe(false);
    expect(isRecentSignIn(at(24 * 60 * 60 * 1000), NOW)).toBe(false);
    expect(isRecentSignIn({ amr: ["password"], iat: seconds(NOW) }, NOW)).toBe(false);
    expect(isRecentSignIn(null, NOW)).toBe(false);
  });

  it("allows a minute of clock skew into the future and no more", () => {
    expect(isRecentSignIn(at(-30_000), NOW)).toBe(true);
    expect(isRecentSignIn(at(-10 * 60 * 1000), NOW)).toBe(false);
  });
});
