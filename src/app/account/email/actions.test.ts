// #704: the account page's email change, end to end through the action with Supabase and the
// mailer replaced. The rules themselves are tested in src/lib/auth/emailChange.test.ts.
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  EMAIL_CHANGE_DEMO,
  EMAIL_CHANGE_NEEDS_PASSWORD,
  EMAIL_CHANGE_WRONG_PASSWORD,
} from "@/lib/auth/emailChange";
import { EMAIL_CHANGE_TRIES_SPENT } from "@/lib/auth/emailChangeLimit";

const redirect = vi.hoisted(() =>
  vi.fn((path: string): never => {
    throw new Error(`redirect:${path}`);
  }),
);
vi.mock("next/navigation", () => ({ redirect }));
const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/cache", () => ({ refresh }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/http/siteOrigin", () => ({ canonicalSiteOrigin: () => "https://learn.example" }));

const viewer = vi.hoisted(() => ({ current: { status: "signed_out" } as Record<string, unknown> }));
vi.mock("@/lib/classes/viewer", () => ({ readViewer: async () => viewer.current }));
const demo = vi.hoisted(() => ({ current: null as { email: string; password: string } | null }));
vi.mock("@/lib/auth/demoAccount", () => ({ readDemoAccount: () => demo.current }));

const sendLoggedEmail = vi.hoisted(() =>
  vi.fn<(email: Record<string, unknown>) => Promise<Record<string, unknown>>>(async () => ({
    status: "sent",
    logId: "log-1",
    resendId: "re-1",
  })),
);
vi.mock("@/lib/email/send", () => ({ sendLoggedEmail }));

const calls = vi.hoisted(() => ({
  take: vi.fn<(email: string) => Promise<{ ok: boolean; error?: string }>>(async () => ({
    ok: true,
  })),
  checkPassword: vi.fn<(credentials: unknown) => Promise<{ error: unknown }>>(async () => ({
    error: null,
  })),
  generateLink: vi.fn(async (params: { type: string }) => ({
    data: { properties: { hashed_token: `hash-${params.type}`, email_otp: "123456" } },
    error: null,
  })),
  remember: vi.fn<(oldEmail: string) => Promise<{ error: null }>>(async () => ({ error: null })),
  cancel: vi.fn(async () => ({ error: null as unknown })),
  forget: vi.fn(async () => ({ error: null })),
}));
vi.mock("@/lib/supabase/emailChange", () => ({
  startEmailChangeDeps: (requestHeaders: Headers) => ({
    requestHeaders,
    take: calls.take,
    checkPassword: calls.checkPassword,
    generateLink: calls.generateLink,
    remember: calls.remember,
  }),
  cancelEmailChangeDeps: () => ({ cancel: calls.cancel, forget: calls.forget }),
}));

const { requestEmailChange, cancelPendingEmailChange } = await import("./actions");

const ME = "00000000-0000-4000-8000-000000000704";
let identities: { provider: string }[] = [{ provider: "email" }];
const getUser = vi.fn(async () => ({ data: { user: { id: ME, identities } }, error: null }));

function signedIn(email = "old@school.edu") {
  viewer.current = {
    status: "signed_in",
    userId: ME,
    email,
    role: "student",
    displayName: null,
    supabase: { auth: { getUser } },
  };
}

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

const GOOD = () => form({ email: "new@school.edu", password: "correct horse" });
const idle = { status: "idle" } as const;

beforeEach(() => {
  vi.clearAllMocks();
  demo.current = null;
  identities = [{ provider: "email" }];
  signedIn();
});

describe("requestEmailChange (#704)", () => {
  it("sends a signed-out caller to sign in, back to the account page", async () => {
    viewer.current = { status: "signed_out" };
    await expect(requestEmailChange(idle, GOOD())).rejects.toThrow(
      "redirect:/sign-in?next=%2Faccount",
    );
  });

  it("refuses the demo account and sends nothing", async () => {
    demo.current = { email: "old@school.edu", password: "demo-password" };
    expect(await requestEmailChange(idle, GOOD())).toEqual({
      status: "error",
      error: EMAIL_CHANGE_DEMO,
    });
    expect(calls.checkPassword).not.toHaveBeenCalled();
    expect(sendLoggedEmail).not.toHaveBeenCalled();
  });

  it("tells an account with no password to set one first", async () => {
    identities = [{ provider: "google" }];
    expect(await requestEmailChange(idle, GOOD())).toEqual({
      status: "error",
      error: EMAIL_CHANGE_NEEDS_PASSWORD,
    });
    expect(calls.take).not.toHaveBeenCalled();
  });

  it("refuses a wrong password", async () => {
    calls.checkPassword.mockResolvedValueOnce({ error: { code: "invalid_credentials" } });
    expect(await requestEmailChange(idle, GOOD())).toEqual({
      status: "error",
      error: EMAIL_CHANGE_WRONG_PASSWORD,
      field: "password",
    });
    expect(calls.generateLink).not.toHaveBeenCalled();
    expect(sendLoggedEmail).not.toHaveBeenCalled();
  });

  it("stops at the rate limit before the password is checked", async () => {
    calls.take.mockResolvedValueOnce({ ok: false, error: EMAIL_CHANGE_TRIES_SPENT });
    expect(await requestEmailChange(idle, GOOD())).toEqual({
      status: "error",
      error: EMAIL_CHANGE_TRIES_SPENT,
    });
    expect(calls.take).toHaveBeenCalledWith("old@school.edu");
    expect(calls.checkPassword).not.toHaveBeenCalled();
  });

  it("sends both confirmation emails through the logged mailer, then shows the wait", async () => {
    expect(await requestEmailChange(idle, GOOD())).toEqual({
      status: "sent",
      newEmail: "new@school.edu",
    });
    expect(sendLoggedEmail.mock.calls.map(([email]) => [email.kind, email.to])).toEqual([
      ["email_change_current", "old@school.edu"],
      ["email_change_new", "new@school.edu"],
    ]);
    expect(refresh).toHaveBeenCalledOnce();
  });
});

describe("cancelPendingEmailChange (#704)", () => {
  it("cancels the signed-in person's own change", async () => {
    expect(await cancelPendingEmailChange()).toEqual({ status: "cancelled" });
    expect(calls.cancel).toHaveBeenCalledOnce();
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("refuses the demo account, and says when it could not cancel", async () => {
    demo.current = { email: "old@school.edu", password: "demo-password" };
    expect(await cancelPendingEmailChange()).toEqual({
      status: "error",
      error: EMAIL_CHANGE_DEMO,
    });
    demo.current = null;
    calls.cancel.mockResolvedValueOnce({ error: { code: "42501" } });
    expect(await cancelPendingEmailChange()).toMatchObject({ status: "error" });
  });

  it("sends a signed-out caller to sign in", async () => {
    viewer.current = { status: "signed_out" };
    await expect(cancelPendingEmailChange()).rejects.toThrow("redirect:/sign-in");
  });
});
