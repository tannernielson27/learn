import { describe, expect, it, vi } from "vitest";
import { RATE_LIMIT_BUCKETS, RateLimitUnavailableError } from "@/lib/rateLimit/store";
import { createMemoryRateLimitStore } from "@/lib/rateLimit/testing/memoryStore";
import { EMAIL_UNSUBSCRIBE_LIMIT, takeUnsubscribeAttempt } from "./unsubscribeLimit";

const from = (ip: string) =>
  new Headers({ "x-vercel-id": "iad1::test", "x-vercel-forwarded-for": ip });

describe("takeUnsubscribeAttempt (#707)", () => {
  it("lets a caller through until its budget is spent, then refuses", async () => {
    const store = createMemoryRateLimitStore();
    for (let i = 0; i < EMAIL_UNSUBSCRIBE_LIMIT.attempts; i += 1) {
      expect(await takeUnsubscribeAttempt(from("203.0.113.1"), store)).toEqual({ ok: true });
    }
    expect(await takeUnsubscribeAttempt(from("203.0.113.1"), store)).toEqual({
      ok: false,
      reason: "rate_limited",
    });
    expect(await takeUnsubscribeAttempt(from("203.0.113.2"), store)).toEqual({ ok: true });
    for (const { bucket } of store.hits()) expect(RATE_LIMIT_BUCKETS).toContain(bucket);
  });

  it("counts nothing off the platform", async () => {
    const store = createMemoryRateLimitStore();
    expect(await takeUnsubscribeAttempt(new Headers(), store)).toEqual({ ok: true });
    expect(store.hits()).toEqual([]);
  });

  it("fails closed when the store cannot answer", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const store = {
      hit: () => Promise.reject(new RateLimitUnavailableError("down")),
    };
    expect(await takeUnsubscribeAttempt(from("203.0.113.1"), store)).toEqual({
      ok: false,
      reason: "unavailable",
    });
    logged.mockRestore();
  });
});
