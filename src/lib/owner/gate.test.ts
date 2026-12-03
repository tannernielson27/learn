import { beforeEach, describe, expect, it, vi } from "vitest";

const { notFound, redirect, getClaims, rpc } = vi.hoisted(() => ({
  notFound: vi.fn(() => {
    throw new Error("NEXT_HTTP_ERROR_FALLBACK;404");
  }),
  redirect: vi.fn((to: string) => {
    throw new Error(`NEXT_REDIRECT ${to}`);
  }),
  getClaims: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  notFound,
  redirect,
  // As Next's: its own signals go on up, everything else is the caller's.
  unstable_rethrow: (error: unknown) => {
    if (error instanceof Error && error.message === "DYNAMIC_SERVER_USAGE") throw error;
  },
}));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({ auth: { getClaims } }),
}));
vi.mock("@/lib/supabase/service", () => ({ createSupabaseServiceClient: () => ({ rpc }) }));

import {
  checkOwner,
  isPlatformOwnerViewer,
  requireOwner,
  requireRecentOwner,
  type OwnerGateDeps,
} from "./gate";

const OWNER = "00000000-0000-4000-8000-000000000687";
const NOW = Date.UTC(2026, 11, 3, 12, 0, 0);
const at = (msAgo: number) => [{ method: "password", timestamp: Math.floor((NOW - msAgo) / 1000) }];

function deps(claims: Record<string, unknown> | null, owner = true): OwnerGateDeps {
  return { readClaims: vi.fn(async () => claims), isOwner: vi.fn(async () => owner) };
}

beforeEach(() => {
  notFound.mockClear();
  redirect.mockClear();
  getClaims.mockReset();
  rpc.mockReset();
});

describe("checkOwner", () => {
  it("answers the owner's id, address and claims", async () => {
    const d = deps({ sub: OWNER, email: "owner@learn.example", amr: at(0) });
    await expect(checkOwner(d)).resolves.toEqual({
      userId: OWNER,
      email: "owner@learn.example",
      claims: { sub: OWNER, email: "owner@learn.example", amr: at(0) },
    });
    expect(d.isOwner).toHaveBeenCalledWith(OWNER);
  });

  it("answers null for a visitor, a non-owner, or a check that fails", async () => {
    await expect(checkOwner(deps(null))).resolves.toBeNull();
    await expect(checkOwner(deps({ email: "x@y.z" }))).resolves.toBeNull();
    await expect(checkOwner(deps({ sub: OWNER }, false))).resolves.toBeNull();
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(
      checkOwner({
        readClaims: async () => ({ sub: OWNER }),
        isOwner: async () => {
          throw new Error("is_platform_owner: 08006");
        },
      }),
    ).resolves.toBeNull();
    expect(errors).toHaveBeenCalled();
    errors.mockRestore();
  });

  it("lets Next's own signals through rather than reading them as no owner", async () => {
    await expect(
      checkOwner({
        readClaims: async () => {
          throw new Error("DYNAMIC_SERVER_USAGE");
        },
        isOwner: async () => true,
      }),
    ).rejects.toThrow("DYNAMIC_SERVER_USAGE");
  });
});

describe("requireOwner", () => {
  it("is the ordinary not-found page for a non-owner and for a visitor", async () => {
    await expect(requireOwner(deps({ sub: OWNER }, false))).rejects.toThrow("404");
    await expect(requireOwner(deps(null))).rejects.toThrow("404");
    expect(notFound).toHaveBeenCalledTimes(2);
    expect(redirect).not.toHaveBeenCalled();
  });

  it("lets an owner through, however long ago they signed in", async () => {
    await expect(
      requireOwner(deps({ sub: OWNER, amr: at(24 * 60 * 60 * 1000) })),
    ).resolves.toMatchObject({ userId: OWNER });
  });

  it("reads the session and the owner table by default", async () => {
    getClaims.mockResolvedValue({ data: { claims: { sub: OWNER, email: "o@x.y" } } });
    rpc.mockResolvedValue({ data: true, error: null });
    await expect(requireOwner()).resolves.toMatchObject({ userId: OWNER, email: "o@x.y" });
    expect(rpc).toHaveBeenCalledWith("is_platform_owner", { p_profile: OWNER });
  });
});

describe("requireRecentOwner", () => {
  it("lets an owner who signed in within 15 minutes through", async () => {
    await expect(
      requireRecentOwner(deps({ sub: OWNER, amr: at(10 * 60 * 1000) }), NOW),
    ).resolves.toMatchObject({ userId: OWNER });
    expect(redirect).not.toHaveBeenCalled();
  });

  it("sends a stale sign-in to sign in again, and a non-owner to not found", async () => {
    await expect(
      requireRecentOwner(deps({ sub: OWNER, amr: at(16 * 60 * 1000) }), NOW),
    ).rejects.toThrow("NEXT_REDIRECT /owner/sign-in-again");
    await expect(
      requireRecentOwner(deps({ sub: OWNER, amr: ["password"], iat: NOW / 1000 }), NOW),
    ).rejects.toThrow("NEXT_REDIRECT /owner/sign-in-again");
    await expect(requireRecentOwner(deps({ sub: OWNER, amr: at(0) }, false), NOW)).rejects.toThrow(
      "404",
    );
  });
});

describe("isPlatformOwnerViewer", () => {
  it("answers the owner check, and false on any doubt", async () => {
    rpc.mockResolvedValueOnce({ data: true, error: null });
    await expect(isPlatformOwnerViewer(OWNER)).resolves.toBe(true);
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    rpc.mockResolvedValueOnce({ data: null, error: { code: "42501" } });
    await expect(isPlatformOwnerViewer("someone-else")).resolves.toBe(false);
    errors.mockRestore();
  });
});
