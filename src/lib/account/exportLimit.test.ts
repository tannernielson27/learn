import { describe, expect, it, vi } from "vitest";
import { RATE_LIMIT_BUCKETS, RateLimitUnavailableError } from "@/lib/rateLimit/store";
import { createMemoryRateLimitStore } from "@/lib/rateLimit/testing/memoryStore";
import { ACCOUNT_EXPORT_LIMIT, takeAccountExport } from "./exportLimit";

const USER = "c4a1e8b2-3f6d-4a90-8c71-5b2e9d0f6a34";
const OTHER = "0b9f3c1e-7a52-4d0c-9a51-2f6c1d8e4b10";

describe("takeAccountExport", () => {
  it("allows one download per account in ten minutes", async () => {
    expect(ACCOUNT_EXPORT_LIMIT).toEqual({ attempts: 1, windowMs: 10 * 60_000 });
    let now = 0;
    const store = createMemoryRateLimitStore({ now: () => now });
    expect(await takeAccountExport(USER, store)).toBe("ok");
    expect(await takeAccountExport(USER, store)).toBe("rate_limited");
    expect(await takeAccountExport(OTHER, store)).toBe("ok");
    now = 10 * 60_000;
    expect(await takeAccountExport(USER, store)).toBe("ok");
    expect(store.hits()[0]).toEqual({ bucket: "account_export", key: USER });
    expect(RATE_LIMIT_BUCKETS).toContain("account_export");
  });

  it("fails closed when the store cannot answer, and logs no account id", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const store = createMemoryRateLimitStore();
    store.failWith(new RateLimitUnavailableError("08006"));
    expect(await takeAccountExport(USER, store)).toBe("unavailable");
    expect(logged).toHaveBeenCalled();
    expect(JSON.stringify(logged.mock.calls)).not.toContain(USER);
    logged.mockRestore();
  });
});
