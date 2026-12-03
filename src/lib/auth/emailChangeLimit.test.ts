import { describe, expect, it, vi } from "vitest";
import { RATE_LIMIT_BUCKETS, RateLimitUnavailableError } from "@/lib/rateLimit/store";
import { createMemoryRateLimitStore } from "@/lib/rateLimit/testing/memoryStore";
import {
  createEmailChangeLimiter,
  EMAIL_CHANGE_LIMITS,
  EMAIL_CHANGE_RATE_LIMITED,
  EMAIL_CHANGE_TRIES_SPENT,
  EMAIL_CHANGE_UNAVAILABLE,
  takeEmailChangeAttempt,
} from "./emailChangeLimit";

const SPENT = { ok: false, error: EMAIL_CHANGE_TRIES_SPENT };
const ON_VERCEL = (ip: string) => new Headers({ "x-vercel-id": "iad1::abc", "x-real-ip": ip });

describe("createEmailChangeLimiter (#704)", () => {
  it("counts in its own buckets, which the shared store knows", () => {
    for (const bucket of ["email_change", "email_change_pair", "email_change_account"] as const) {
      expect(RATE_LIMIT_BUCKETS).toContain(bucket);
    }
  });

  it("refuses one account past five password tries, from any network", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const limiter = createEmailChangeLimiter(createMemoryRateLimitStore());
    for (let i = 0; i < EMAIL_CHANGE_LIMITS.perPair.attempts; i += 1) {
      expect(await limiter.take("203.0.113.7", "nurse@school.edu")).toEqual({ ok: true });
    }
    expect(await limiter.take("203.0.113.7", "Nurse@School.edu")).toEqual(SPENT);
    for (
      let i = EMAIL_CHANGE_LIMITS.perPair.attempts;
      i < EMAIL_CHANGE_LIMITS.perAddress.attempts;
      i += 1
    ) {
      expect(await limiter.take(`198.51.100.${i}`, "nurse@school.edu")).toEqual({ ok: true });
    }
    expect(await limiter.take("192.0.2.1", "nurse@school.edu")).toEqual(SPENT);
    expect(JSON.stringify(warn.mock.calls)).not.toContain("nurse");
    warn.mockRestore();
  });

  it("refuses one caller across many accounts", async () => {
    const limiter = createEmailChangeLimiter(createMemoryRateLimitStore());
    for (let i = 0; i < EMAIL_CHANGE_LIMITS.perCaller.attempts; i += 1) {
      await limiter.take("203.0.113.7", `person${i}@school.edu`);
    }
    expect(await limiter.take("203.0.113.7", "another@school.edu")).toEqual({
      ok: false,
      error: EMAIL_CHANGE_RATE_LIMITED,
    });
  });

  it("refuses when the store cannot answer", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const limiter = createEmailChangeLimiter({
      hit: () => Promise.reject(new RateLimitUnavailableError("down")),
    });
    expect(await limiter.take("203.0.113.7", "nurse@school.edu")).toEqual({
      ok: false,
      error: EMAIL_CHANGE_UNAVAILABLE,
    });
    error.mockRestore();
  });

  it("takes the caller from the request", async () => {
    const limiter = createEmailChangeLimiter(createMemoryRateLimitStore());
    expect(
      await takeEmailChangeAttempt(ON_VERCEL("203.0.113.7"), "nurse@school.edu", limiter),
    ).toEqual({ ok: true });
  });
});
