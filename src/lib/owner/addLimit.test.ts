import { describe, expect, it, vi } from "vitest";
import { RATE_LIMIT_BUCKETS, RateLimitUnavailableError } from "@/lib/rateLimit/store";
import { createMemoryRateLimitStore } from "@/lib/rateLimit/testing/memoryStore";
import { OWNER_ADD_LIMIT, takeOwnerAdd } from "./addLimit";

const OWNER = "c4a1e8b2-3f6d-4a90-8c71-5b2e9d0f6a34";
const OTHER = "0b9f3c1e-7a52-4d0c-9a51-2f6c1d8e4b10";

describe("takeOwnerAdd", () => {
  it("is 30 an hour, in its own bucket", () => {
    expect(OWNER_ADD_LIMIT).toEqual({ attempts: 30, windowMs: 3_600_000 });
    expect(RATE_LIMIT_BUCKETS).toContain("owner_add_person");
  });

  it("lets an owner through until their budget is spent, then refuses only them", async () => {
    const store = createMemoryRateLimitStore();
    for (let i = 0; i < OWNER_ADD_LIMIT.attempts; i += 1) {
      expect(await takeOwnerAdd(OWNER, store)).toBe("ok");
    }
    expect(await takeOwnerAdd(OWNER, store)).toBe("rate_limited");
    expect(await takeOwnerAdd(OTHER, store)).toBe("ok");
    expect(store.hits()[0]).toEqual({ bucket: "owner_add_person", key: OWNER });
  });

  it("fails closed when the store cannot answer, logging no id", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const store = createMemoryRateLimitStore();
    store.failWith(new RateLimitUnavailableError("08006"));
    expect(await takeOwnerAdd(OWNER, store)).toBe("unavailable");
    expect(JSON.stringify(logged.mock.calls)).not.toContain(OWNER);
    logged.mockRestore();
  });
});
