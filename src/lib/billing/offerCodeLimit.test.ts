import { describe, expect, it, vi } from "vitest";
import { RATE_LIMIT_BUCKETS, RateLimitUnavailableError } from "@/lib/rateLimit/store";
import { createMemoryRateLimitStore } from "@/lib/rateLimit/testing/memoryStore";
import { OFFER_CODE_LIMIT, takeOfferCodeAttempt } from "./offerCodeLimit";

const from = (ip: string, extra: Record<string, string> = {}) =>
  new Headers({ "x-vercel-id": "iad1::test", "x-vercel-forwarded-for": ip, ...extra });

describe("takeOfferCodeAttempt", () => {
  it("lets a network through ten times in fifteen minutes, then refuses", async () => {
    expect(OFFER_CODE_LIMIT).toEqual({ attempts: 10, windowMs: 15 * 60_000 });
    const store = createMemoryRateLimitStore();
    for (let i = 0; i < OFFER_CODE_LIMIT.attempts; i += 1) {
      expect(await takeOfferCodeAttempt(from("203.0.113.1"), store)).toEqual({ ok: true });
    }
    expect(await takeOfferCodeAttempt(from("203.0.113.1"), store)).toEqual({
      ok: false,
      reason: "rate_limited",
    });
    expect(await takeOfferCodeAttempt(from("203.0.113.2"), store)).toEqual({ ok: true });
  });

  it("counts in its own bucket of the shared store, on the address the platform reports", async () => {
    const store = createMemoryRateLimitStore();
    await takeOfferCodeAttempt(from("203.0.113.9", { "x-forwarded-for": "198.51.100.1" }), store);
    expect(store.hits()).toEqual([{ bucket: "offer_code_redeem", key: "203.0.113.9" }]);
    expect(RATE_LIMIT_BUCKETS).toContain("offer_code_redeem");
  });

  it("counts nothing off the platform, where no address can be trusted", async () => {
    const store = createMemoryRateLimitStore();
    expect(await takeOfferCodeAttempt(new Headers(), store)).toEqual({ ok: true });
    expect(store.hits()).toEqual([]);
  });

  it("fails closed when the store cannot answer, and logs no address", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const store = createMemoryRateLimitStore();
    store.failWith(new RateLimitUnavailableError("08006"));
    expect(await takeOfferCodeAttempt(from("203.0.113.3"), store)).toEqual({
      ok: false,
      reason: "unavailable",
    });
    expect(JSON.stringify(logged.mock.calls)).not.toContain("203.0.113.3");
    logged.mockRestore();
  });
});
