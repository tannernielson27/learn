import { beforeEach, describe, expect, it, vi } from "vitest";

const redirect = vi.fn((to: string) => {
  throw new Error(`redirect:${to}`);
});
vi.mock("next/navigation", () => ({ redirect }));

const verifyOtp = vi.fn(async () => ({ error: null as unknown }));
let claims: Record<string, unknown> = { sub: "user-1", app_metadata: {} };
const getClaims = vi.fn(async () => ({ data: { claims } }));
const refreshSession = vi.fn(async () => ({ error: null }));
const signOut = vi.fn<(options: { scope: string }) => Promise<{ error: null }>>(async () => ({
  error: null,
}));
const updateUser = vi.fn<(attributes: { password: string }) => Promise<{ error: null }>>(
  async () => ({ error: null }),
);
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    auth: { verifyOtp, getClaims, refreshSession, signOut, updateUser },
  }),
}));

const updateUserById = vi.fn<
  (userId: string, attributes: Record<string, unknown>) => Promise<{ error: null }>
>(async () => ({ error: null }));
vi.mock("@/lib/supabase/service", () => ({
  createSupabaseServiceClient: () => ({ auth: { admin: { updateUserById } } }),
}));

// #704: the notice to the old address goes through the logged mailer; nothing real is sent.
const sendLoggedEmail = vi.fn<(email: Record<string, unknown>) => Promise<Record<string, unknown>>>(
  async () => ({ status: "sent", logId: "log-1", resendId: "re-1" }),
);
vi.mock("@/lib/email/send", () => ({ sendLoggedEmail }));

const { confirmSignIn } = await import("./actions");

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

beforeEach(() => {
  vi.clearAllMocks();
  claims = { sub: "user-1", app_metadata: {} };
});

describe("confirmSignIn (#305)", () => {
  it("verifies the posted token hash, then follows the safe next", async () => {
    await expect(
      confirmSignIn(form({ token_hash: "abc", type: "email", next: "/learn" })),
    ).rejects.toThrow("redirect:/learn");
    expect(verifyOtp).toHaveBeenCalledWith({ token_hash: "abc", type: "email" });
    // An account that was never marked unconfirmed is left exactly as it is.
    expect(updateUserById).not.toHaveBeenCalled();
  });

  it("sends a spent or expired link to sign-in with a generic reason", async () => {
    verifyOtp.mockResolvedValueOnce({ error: new Error("Token has expired") });
    await expect(
      confirmSignIn(form({ token_hash: "old", type: "email", next: "/learn" })),
    ).rejects.toThrow("redirect:/sign-in?error=link&next=%2Flearn");
  });

  it("never reaches Supabase for a post without a token", async () => {
    await expect(confirmSignIn(form({ type: "email", next: "/learn" }))).rejects.toThrow(
      "redirect:/sign-in?error=link&next=%2Flearn",
    );
    expect(verifyOtp).not.toHaveBeenCalled();
  });
});

describe("confirmSignIn for an account that joined with a password", () => {
  it("marks the address confirmed once the link has worked, and refreshes the token", async () => {
    claims = { sub: "user-9", app_metadata: { learn_email_unconfirmed: true } };
    await expect(
      confirmSignIn(form({ token_hash: "abc", type: "email", next: "/learn" })),
    ).rejects.toThrow("redirect:/learn");
    expect(updateUserById).toHaveBeenCalledWith("user-9", {
      app_metadata: { learn_email_unconfirmed: null },
    });
    expect(refreshSession).toHaveBeenCalledTimes(1);
    // The same browser that made the account: its password and its sessions are left alone.
    expect(updateUser).not.toHaveBeenCalled();
    expect(signOut).not.toHaveBeenCalled();
  });

  it("retires the password, signs out the others and asks for a new password when this browser was not signed in to the account", async () => {
    claims = { sub: "user-9", app_metadata: { learn_email_unconfirmed: true } };
    getClaims.mockResolvedValueOnce({ data: { claims: {} } });
    await expect(
      confirmSignIn(form({ token_hash: "abc", type: "email", next: "/learn" })),
    ).rejects.toThrow("redirect:/account/password?next=%2Flearn&confirmed=1");
    // On the session the link has just made, never the admin API, which would end that session too.
    expect(updateUser).toHaveBeenCalledWith({
      password: expect.stringMatching(/^[A-Za-z0-9_-]{40,72}$/),
    });
    expect(JSON.stringify(updateUserById.mock.calls)).not.toContain("password");
    expect(signOut).toHaveBeenCalledWith({ scope: "others" });
  });

  it("touches no password for an account that was never marked unconfirmed", async () => {
    getClaims.mockResolvedValueOnce({ data: { claims: {} } });
    await expect(
      confirmSignIn(form({ token_hash: "abc", type: "email", next: "/learn" })),
    ).rejects.toThrow("redirect:/learn");
    expect(updateUserById).not.toHaveBeenCalled();
    expect(updateUser).not.toHaveBeenCalled();
    expect(signOut).not.toHaveBeenCalled();
  });

  it("confirms nothing when the link failed", async () => {
    claims = { sub: "user-9", app_metadata: { learn_email_unconfirmed: true } };
    verifyOtp.mockResolvedValueOnce({ error: new Error("Token has expired") });
    await expect(
      confirmSignIn(form({ token_hash: "old", type: "email", next: "/learn" })),
    ).rejects.toThrow("redirect:/sign-in?error=link&next=%2Flearn");
    expect(updateUserById).not.toHaveBeenCalled();
  });
});

describe("confirmSignIn for a sign-in email change (#704)", () => {
  const LINK = { token_hash: "abc", type: "email_change", next: "/account" };
  const changed = {
    id: "user-1",
    email: "new@school.edu",
    app_metadata: { learn_email_change_from: "old@school.edu" },
  };

  it("after the first of the two links, says so on the account page and sends nothing", async () => {
    verifyOtp.mockResolvedValueOnce({ data: { session: null, user: null }, error: null } as never);
    await expect(confirmSignIn(form(LINK))).rejects.toThrow(
      "redirect:/account?email_change=one#email",
    );
    expect(verifyOtp).toHaveBeenCalledWith({ token_hash: "abc", type: "email_change" });
    expect(sendLoggedEmail).not.toHaveBeenCalled();
    expect(signOut).not.toHaveBeenCalled();
  });

  it("after the second, signs out the other devices, tells the old address, and forgets it", async () => {
    verifyOtp.mockResolvedValueOnce({
      data: { session: { access_token: "a" }, user: changed },
      error: null,
    } as never);
    await expect(confirmSignIn(form(LINK))).rejects.toThrow(
      "redirect:/account?email_change=done#email",
    );
    expect(signOut).toHaveBeenCalledWith({ scope: "others" });
    expect(sendLoggedEmail).toHaveBeenCalledOnce();
    expect(sendLoggedEmail.mock.calls[0]![0]).toMatchObject({
      kind: "email_changed",
      to: "old@school.edu",
      profileId: "user-1",
    });
    expect(updateUserById).toHaveBeenCalledWith("user-1", {
      app_metadata: { learn_email_change_from: null },
    });
  });

  it("goes back to the account page saying it did not work when the link fails", async () => {
    verifyOtp.mockResolvedValueOnce({ data: null, error: new Error("expired") } as never);
    await expect(confirmSignIn(form(LINK))).rejects.toThrow(
      "redirect:/account?email_change=failed#email",
    );
    expect(sendLoggedEmail).not.toHaveBeenCalled();
  });
});
