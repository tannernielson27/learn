import { describe, expect, it, vi } from "vitest";
import { RATE_LIMIT_BUCKETS, RateLimitUnavailableError } from "@/lib/rateLimit/store";
import { createMemoryRateLimitStore } from "@/lib/rateLimit/testing/memoryStore";
import { ACCOUNT_DELETE_LIMIT, takeAccountDelete } from "./deleteLimit";

const USER = "c4a1e8b2-3f6d-4a90-8c71-5b2e9d0f6a34";

describe("takeAccountDelete", () => {
  it("allows five tries per account in fifteen minutes", async () => {
    expect(ACCOUNT_DELETE_LIMIT).toEqual({ attempts: 5, windowMs: 15 * 60_000 });
    let now = 0;
    const store = createMemoryRateLimitStore({ now: () => now });
    for (let i = 0; i < 5; i += 1) expect(await takeAccountDelete(USER, store)).toBe("ok");
    expect(await takeAccountDelete(USER, store)).toBe("rate_limited");
    now = 15 * 60_000;
    expect(await takeAccountDelete(USER, store)).toBe("ok");
    expect(store.hits()[0]).toEqual({ bucket: "account_delete", key: USER });
    expect(RATE_LIMIT_BUCKETS).toContain("account_delete");
  });

  it("fails closed when the store cannot answer, and logs no account id", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const store = createMemoryRateLimitStore();
    store.failWith(new RateLimitUnavailableError("08006"));
    expect(await takeAccountDelete(USER, store)).toBe("unavailable");
    expect(JSON.stringify(logged.mock.calls)).not.toContain(USER);
    logged.mockRestore();
  });
});
