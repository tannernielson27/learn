import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { completeGoogleCallback, type GoogleCallbackDeps } from "./googleCallback";
import { TERMS_ACCEPTED_KEY } from "./googleSignIn";

let claims: Record<string, unknown>;
let deps: { [K in keyof GoogleCallbackDeps]: Mock<GoogleCallbackDeps[K]> };

beforeEach(() => {
  claims = { sub: "user-1", email: "pat@example.com", app_metadata: { provider: "email" } };
  deps = {
    signedInBefore: vi.fn(async (): Promise<string | null> => null),
    exchange: vi.fn<(code: string) => Promise<{ error: unknown }>>(async () => ({ error: null })),
    claims: vi.fn(async () => claims),
    isDemo: vi.fn<(email: string) => boolean>(() => false),
    signOut: vi.fn(async () => undefined),
    markConfirmed: vi.fn(async (): Promise<{ userId: string } | null> => null),
    endEarlierAccess: vi.fn(async () => false),
    home: vi.fn(async (target: string) => (target === "/author" ? "/learn" : target)),
  };
});

const intent = { role: null, code: null, next: "/c/inviteToken123" };

describe("completeGoogleCallback (#710)", () => {
  it("exchanges the code and follows the intent's next", async () => {
    await expect(completeGoogleCallback({ code: "pkce-code" }, intent, deps)).resolves.toBe(
      "/c/inviteToken123",
    );
    expect(deps.exchange).toHaveBeenCalledWith("pkce-code");
  });

  it("names the person's own home when nowhere was asked for", async () => {
    await expect(completeGoogleCallback({ code: "c" }, null, deps)).resolves.toBe("/learn");
  });

  it("sends a cancelled or failed trip back to sign-in, keeping next", async () => {
    await expect(completeGoogleCallback({ error: "access_denied" }, intent, deps)).resolves.toBe(
      "/sign-in?error=google&next=%2Fc%2FinviteToken123",
    );
    expect(deps.exchange).not.toHaveBeenCalled();
  });

  it("says when Supabase refused to make a new account", async () => {
    await expect(
      completeGoogleCallback({ error: "server_error", error_code: "signup_disabled" }, null, deps),
    ).resolves.toBe("/sign-in?error=google-no-account");
  });

  it("refuses a callback with no code", async () => {
    await expect(completeGoogleCallback({}, null, deps)).resolves.toBe("/sign-in?error=google");
  });

  it("refuses a code that will not exchange", async () => {
    deps.exchange.mockResolvedValueOnce({ error: { status: 400, code: "bad_code_verifier" } });
    await expect(completeGoogleCallback({ code: "c" }, null, deps)).resolves.toBe(
      "/sign-in?error=google",
    );
  });

  it("refuses the demo account and signs it straight out", async () => {
    deps.isDemo.mockReturnValueOnce(true);
    await expect(completeGoogleCallback({ code: "c" }, intent, deps)).resolves.toBe(
      "/sign-in?error=google&next=%2Fc%2FinviteToken123",
    );
    expect(deps.signOut).toHaveBeenCalledTimes(1);
  });

  it("holds a first-time Google account on the completion step, intent and all", async () => {
    claims = { sub: "user-2", app_metadata: { provider: "google" } };
    await expect(
      completeGoogleCallback(
        { code: "c" },
        { role: "teacher", code: null, next: "/b/passToken" },
        deps,
      ),
    ).resolves.toBe("/auth/finish?role=teacher&next=%2Fb%2FpassToken");
  });

  it("lets a Google account that has accepted the Terms straight through", async () => {
    claims = { sub: "user-2", app_metadata: { provider: "google", [TERMS_ACCEPTED_KEY]: true } };
    await expect(completeGoogleCallback({ code: "c" }, intent, deps)).resolves.toBe(
      "/c/inviteToken123",
    );
  });

  it("treats Google as proof of an unconfirmed address, and retires a stranger's password", async () => {
    deps.markConfirmed.mockResolvedValueOnce({ userId: "user-1" });
    await expect(completeGoogleCallback({ code: "c" }, intent, deps)).resolves.toBe(
      "/account/password?next=%2Fc%2FinviteToken123&confirmed=1",
    );
    expect(deps.endEarlierAccess).toHaveBeenCalledWith({ userId: "user-1" }, null);
  });

  it("changes nothing for the browser already signed in to the account (Connect Google)", async () => {
    deps.signedInBefore.mockResolvedValueOnce("user-1");
    deps.markConfirmed.mockResolvedValueOnce({ userId: "user-1" });
    await expect(
      completeGoogleCallback({ code: "c" }, { role: null, code: null, next: "/account" }, deps),
    ).resolves.toBe("/account");
    expect(deps.endEarlierAccess).toHaveBeenCalledWith({ userId: "user-1" }, "user-1");
  });
});
