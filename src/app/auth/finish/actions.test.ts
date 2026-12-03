import { beforeEach, describe, expect, it, vi } from "vitest";

const redirect = vi.fn((to: string) => {
  throw new Error(`redirect:${to}`);
});
vi.mock("next/navigation", () => ({ redirect }));

let claims: Record<string, unknown> | null;
const getClaims = vi.fn(async () => ({ data: claims ? { claims } : null }));
const refreshSession = vi.fn(async () => ({ error: null }));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({ auth: { getClaims, refreshSession } }),
}));

const updateUserById = vi.fn<(id: string, attrs: unknown) => Promise<{ error: unknown }>>(
  async () => ({
    error: null,
  }),
);
const rpc = vi.fn<(name: string, args: unknown) => Promise<{ error: unknown }>>(async () => ({
  error: null,
}));
const eq = vi.fn(async () => ({ error: null }));
const update = vi.fn<(values: unknown) => { eq: typeof eq }>(() => ({ eq }));
vi.mock("@/lib/supabase/service", () => ({
  createSupabaseServiceClient: () => ({
    auth: { admin: { updateUserById } },
    rpc,
    from: () => ({ update }),
  }),
}));

const { finishGoogleSignUp } = await import("./actions");
const { TERMS_ACCEPTED_KEY } = await import("@/lib/auth/googleSignIn");

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

const IDLE = { status: "idle" } as const;

beforeEach(() => {
  vi.clearAllMocks();
  claims = { sub: "user-g", app_metadata: { provider: "google" } };
});

describe("finishGoogleSignUp (#710)", () => {
  it("accepts the Terms, then gives a teacher a workspace through the same call sign-up makes", async () => {
    await expect(
      finishGoogleSignUp(IDLE, form({ role: "teacher", displayName: "Pat Lee" })),
    ).rejects.toThrow("redirect:/author");
    expect(updateUserById).toHaveBeenCalledWith("user-g", {
      app_metadata: { [TERMS_ACCEPTED_KEY]: true },
    });
    expect(refreshSession).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith({ display_name: "Pat Lee" });
    expect(rpc).toHaveBeenCalledWith("register_instructor", {
      p_user: "user-g",
      p_workspace: "Pat Lee’s workspace",
    });
  });

  it("sends a student on to join the class from the carried code", async () => {
    await expect(
      finishGoogleSignUp(IDLE, form({ role: "student", displayName: "Sam", code: "CLASS1" })),
    ).rejects.toThrow("redirect:/welcome?code=CLASS1");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("sends someone with an invitation back to it, with no workspace of their own", async () => {
    await expect(
      finishGoogleSignUp(IDLE, form({ displayName: "Sam", next: "/w/inviteToken" })),
    ).rejects.toThrow("redirect:/w/inviteToken");
    expect(rpc).not.toHaveBeenCalled();
    expect(updateUserById).toHaveBeenCalled();
  });

  it("asks for a role when nothing implies one, and accepts nothing yet", async () => {
    await expect(finishGoogleSignUp(IDLE, form({ displayName: "Sam" }))).resolves.toMatchObject({
      status: "error",
      field: "role",
    });
    expect(updateUserById).not.toHaveBeenCalled();
  });

  it("asks for a name, and accepts nothing yet", async () => {
    await expect(
      finishGoogleSignUp(IDLE, form({ role: "student", displayName: "  " })),
    ).resolves.toMatchObject({ status: "error", field: "displayName" });
    expect(updateUserById).not.toHaveBeenCalled();
  });

  it("never follows an unsafe next", async () => {
    await expect(
      finishGoogleSignUp(
        IDLE,
        form({ role: "teacher", displayName: "Pat", next: "https://evil.example" }),
      ),
    ).rejects.toThrow("redirect:/author");
  });

  it("stops when the Terms could not be recorded, so nothing is set up half way", async () => {
    updateUserById.mockResolvedValueOnce({ error: { status: 500 } });
    await expect(
      finishGoogleSignUp(IDLE, form({ role: "teacher", displayName: "Pat" })),
    ).resolves.toMatchObject({ status: "error" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("does nothing for an account that has nothing to finish", async () => {
    claims = { sub: "user-e", app_metadata: { provider: "email" } };
    await expect(
      finishGoogleSignUp(IDLE, form({ role: "teacher", displayName: "Pat" })),
    ).rejects.toThrow("redirect:/");
    expect(updateUserById).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("sends a signed-out caller to sign in", async () => {
    claims = null;
    await expect(
      finishGoogleSignUp(IDLE, form({ role: "teacher", displayName: "Pat" })),
    ).rejects.toThrow("redirect:/sign-in");
  });
});
