import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const redirect = vi.fn((to: string) => {
  throw new Error(`redirect:${to}`);
});
vi.mock("next/navigation", () => ({ redirect }));
const revalidatePath = vi.fn();
vi.mock("next/cache", () => ({ revalidatePath }));

const cookieSet = vi.fn();
vi.mock("next/headers", () => ({
  cookies: async () => ({ set: cookieSet }),
  headers: async () => new Headers({ host: "learn.test", "x-forwarded-proto": "https" }),
}));

type OAuthAnswer = { data: { url: string }; error: unknown };
const signInWithOAuth = vi.fn<(options: unknown) => Promise<OAuthAnswer>>(async () => ({
  data: { url: "https://project.supabase.co/auth/v1/authorize?provider=google" },
  error: null,
}));
const linkIdentity = vi.fn<(options: unknown) => Promise<OAuthAnswer>>(async () => ({
  data: { url: "https://project.supabase.co/auth/v1/user/identities/authorize" },
  error: null,
}));
const unlinkIdentity = vi.fn<(identity: unknown) => Promise<{ error: unknown }>>(async () => ({
  error: null,
}));
let identities: { provider: string; identity_id: string }[] = [];
const getUserIdentities = vi.fn(async () => ({ data: { identities }, error: null }));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    auth: { signInWithOAuth, linkIdentity, unlinkIdentity, getUserIdentities },
  }),
}));

let viewer: Record<string, unknown> = { status: "signed_out" };
vi.mock("@/lib/classes/viewer", () => ({ readViewer: async () => viewer }));

const { continueWithGoogle, connectGoogle, disconnectGoogle } = await import("./actions");
const { openGoogleIntent, GOOGLE_INTENT_COOKIE } = await import("@/lib/auth/googleSignIn");

const SECRET = "test-secret-key";

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NEXT_PUBLIC_GOOGLE_SIGN_IN", "1");
  vi.stubEnv("SUPABASE_SECRET_KEY", SECRET);
  vi.stubEnv("DEMO_ACCOUNT_EMAIL", "demo@learnursing.app");
  vi.stubEnv("DEMO_ACCOUNT_PASSWORD", "demo-password-long");
  viewer = { status: "signed_out" };
  identities = [];
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("continueWithGoogle (#710)", () => {
  it("does nothing with the flag off", async () => {
    vi.stubEnv("NEXT_PUBLIC_GOOGLE_SIGN_IN", "");
    await expect(continueWithGoogle(form({ next: "/learn" }))).rejects.toThrow("redirect:/sign-in");
    expect(signInWithOAuth).not.toHaveBeenCalled();
    expect(cookieSet).not.toHaveBeenCalled();
  });

  it("starts a PKCE trip to Google that returns to the callback, asking which account", async () => {
    await expect(continueWithGoogle(form({ next: "/learn" }))).rejects.toThrow(
      "redirect:https://project.supabase.co/auth/v1/authorize?provider=google",
    );
    expect(signInWithOAuth).toHaveBeenCalledWith({
      provider: "google",
      options: {
        redirectTo: "https://learn.test/auth/callback",
        queryParams: { prompt: "select_account" },
      },
    });
  });

  it("seals the intent into a short-lived, http-only cookie the callback can open", async () => {
    await expect(
      continueWithGoogle(form({ role: "student", code: "CLASS1", next: "/c/inviteToken" })),
    ).rejects.toThrow(/^redirect:https:/);
    const [name, value, options] = cookieSet.mock.calls[0] as [string, string, object];
    expect(name).toBe(GOOGLE_INTENT_COOKIE);
    expect(options).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/auth" });
    expect(openGoogleIntent(value, SECRET)).toEqual({
      role: "student",
      code: "CLASS1",
      next: "/c/inviteToken",
    });
  });

  it("never carries an open redirect, whatever the form says", async () => {
    await expect(continueWithGoogle(form({ next: "https://evil.example/" }))).rejects.toThrow(
      /^redirect:https:\/\/project/,
    );
    const value = cookieSet.mock.calls[0]?.[1] as string;
    expect(openGoogleIntent(value, SECRET)?.next).toBe("/author");
  });

  it("goes back to sign-in when Supabase gives no address", async () => {
    signInWithOAuth.mockResolvedValueOnce({ data: { url: "" }, error: { status: 500 } });
    await expect(continueWithGoogle(form({ next: "/learn" }))).rejects.toThrow(
      "redirect:/sign-in?error=google&next=%2Flearn",
    );
  });
});

describe("connectGoogle", () => {
  it("links Google to the signed-in account and comes back to the account page", async () => {
    viewer = { status: "signed_in", email: "pat@example.com", userId: "u1", role: "student" };
    await expect(connectGoogle()).rejects.toThrow(
      "redirect:https://project.supabase.co/auth/v1/user/identities/authorize",
    );
    expect(linkIdentity).toHaveBeenCalledWith({
      provider: "google",
      options: {
        redirectTo: "https://learn.test/auth/callback",
        queryParams: { prompt: "select_account" },
      },
    });
    expect(openGoogleIntent(cookieSet.mock.calls[0]?.[1] as string, SECRET)?.next).toBe(
      "/account#connected-accounts",
    );
  });

  it("refuses the demo account", async () => {
    viewer = {
      status: "signed_in",
      email: "demo@learnursing.app",
      userId: "d",
      role: "instructor",
    };
    await expect(connectGoogle()).resolves.toMatchObject({ status: "error" });
    expect(linkIdentity).not.toHaveBeenCalled();
  });

  it("refuses with the flag off", async () => {
    vi.stubEnv("NEXT_PUBLIC_GOOGLE_SIGN_IN", "0");
    viewer = { status: "signed_in", email: "pat@example.com", userId: "u1", role: "student" };
    await expect(connectGoogle()).resolves.toMatchObject({ status: "error" });
    expect(linkIdentity).not.toHaveBeenCalled();
  });

  it("sends a signed-out caller to sign in", async () => {
    await expect(connectGoogle()).rejects.toThrow("redirect:/sign-in");
  });
});

describe("disconnectGoogle", () => {
  const google = { provider: "google", identity_id: "g1" };
  const email = { provider: "email", identity_id: "e1" };

  beforeEach(() => {
    viewer = { status: "signed_in", email: "pat@example.com", userId: "u1", role: "student" };
  });

  it("unlinks Google when a password still signs the account in", async () => {
    identities = [email, google];
    await expect(disconnectGoogle()).resolves.toEqual({ status: "done" });
    expect(unlinkIdentity).toHaveBeenCalledWith(google);
    expect(revalidatePath).toHaveBeenCalledWith("/account");
  });

  it("refuses when Google is the only way to sign in", async () => {
    identities = [google];
    await expect(disconnectGoogle()).resolves.toMatchObject({
      status: "error",
    });
    expect(unlinkIdentity).not.toHaveBeenCalled();
  });

  it("refuses the demo account", async () => {
    viewer = {
      status: "signed_in",
      email: "demo@learnursing.app",
      userId: "d",
      role: "instructor",
    };
    identities = [email, google];
    await expect(disconnectGoogle()).resolves.toMatchObject({
      status: "error",
    });
    expect(unlinkIdentity).not.toHaveBeenCalled();
  });

  it("says so when Supabase refuses", async () => {
    identities = [email, google];
    unlinkIdentity.mockResolvedValueOnce({ error: { status: 422, code: "single_identity" } });
    await expect(disconnectGoogle()).resolves.toMatchObject({
      status: "error",
    });
  });
});
