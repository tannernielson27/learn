import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireOwner: vi.fn(),
  signOut: vi.fn(),
  redirect: vi.fn((to: string) => {
    throw new Error(`NEXT_REDIRECT ${to}`);
  }),
}));

vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/owner/gate", () => ({ requireOwner: mocks.requireOwner }));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({ auth: { signOut: mocks.signOut } }),
}));

import { signInAgainAction } from "./actions";

beforeEach(() => {
  mocks.requireOwner.mockReset();
  mocks.signOut.mockReset();
});

describe("signInAgainAction", () => {
  it("signs this browser out and goes to sign-in, coming back to People", async () => {
    mocks.requireOwner.mockResolvedValue({ userId: "o" });
    mocks.signOut.mockResolvedValue({ error: null });
    await expect(signInAgainAction()).rejects.toThrow(
      "NEXT_REDIRECT /sign-in?next=%2Fowner%2Fpeople",
    );
    expect(mocks.signOut).toHaveBeenCalledWith({ scope: "local" });
  });

  it("does nothing for anyone the owner gate turns away", async () => {
    mocks.requireOwner.mockRejectedValue(new Error("NEXT_HTTP_ERROR_FALLBACK;404"));
    await expect(signInAgainAction()).rejects.toThrow("404");
    expect(mocks.signOut).not.toHaveBeenCalled();
  });
});
