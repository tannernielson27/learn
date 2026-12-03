import { describe, expect, it } from "vitest";
import {
  callbackFailure,
  canDisconnectGoogle,
  finishSignUpPath,
  GOOGLE_INTENT_MAX_AGE_SECONDS,
  googleSignInEnabled,
  hasGoogleIdentity,
  isInviteNext,
  needsGoogleSignUp,
  openGoogleIntent,
  readGoogleIntent,
  sealGoogleIntent,
  TERMS_ACCEPTED_KEY,
} from "./googleSignIn";

const SECRET = "server-secret-for-tests";
const NOW = 1_800_000_000_000;

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

describe("googleSignIn: the flag", () => {
  it("is on only for exactly '1'", () => {
    expect(googleSignInEnabled("1")).toBe(true);
    for (const value of [undefined, "", "0", "true", "yes", " 1"]) {
      expect(googleSignInEnabled(value)).toBe(false);
    }
  });
});

describe("readGoogleIntent", () => {
  it("keeps a role, a class code and a safe next", () => {
    expect(
      readGoogleIntent(form({ role: "teacher", code: "ABC-123", next: "/author/banks" })),
    ).toEqual({ role: "teacher", code: "ABC-123", next: "/author/banks" });
  });

  it("drops what it does not recognise", () => {
    expect(readGoogleIntent(form({ role: "admin", code: "<script>", next: "" }))).toEqual({
      role: null,
      code: null,
      next: "/author",
    });
  });

  it.each([
    "https://evil.example/",
    "//evil.example",
    "/\\evil.example",
    "/%2F%2Fevil.example",
    "javascript:alert(1)",
    "/auth/callback",
    "/sign-in?next=https://evil.example",
  ])("refuses an open redirect in next: %s", (next) => {
    expect(readGoogleIntent(form({ next })).next).toBe("/author");
  });
});

describe("sealGoogleIntent / openGoogleIntent", () => {
  const intent = { role: "student" as const, code: "CLASS1", next: "/c/abcdefghijkl" };

  it("round-trips an intent under the same secret", () => {
    const sealed = sealGoogleIntent(intent, SECRET, NOW);
    expect(openGoogleIntent(sealed, SECRET, NOW + 1000)).toEqual(intent);
  });

  it("refuses an intent sealed under another secret", () => {
    const sealed = sealGoogleIntent(intent, "another-secret", NOW);
    expect(openGoogleIntent(sealed, SECRET, NOW)).toBeNull();
  });

  it("refuses an intent whose body was changed", () => {
    const sealed = sealGoogleIntent(intent, SECRET, NOW);
    const [, signature] = sealed.split(".");
    const forged = Buffer.from(
      JSON.stringify({ role: "teacher", code: null, next: "https://evil.example", exp: NOW * 2 }),
    ).toString("base64url");
    expect(openGoogleIntent(`${forged}.${signature}`, SECRET, NOW)).toBeNull();
  });

  it("refuses an intent that has expired", () => {
    const sealed = sealGoogleIntent(intent, SECRET, NOW);
    const later = NOW + (GOOGLE_INTENT_MAX_AGE_SECONDS + 1) * 1000;
    expect(openGoogleIntent(sealed, SECRET, later)).toBeNull();
  });

  it("checks next again on the way out, even under a good signature", () => {
    // Sealed by a server that let a bad path through: the reader still refuses it.
    const sealed = sealGoogleIntent(
      { role: null, code: null, next: "//evil.example" },
      SECRET,
      NOW,
    );
    expect(openGoogleIntent(sealed, SECRET, NOW)?.next).toBe("/author");
  });

  it.each([undefined, null, "", "abc", "a.b.c", ".", "%%%.%%%"])(
    "reads nothing from a missing or malformed cookie: %s",
    (value) => {
      expect(openGoogleIntent(value, SECRET, NOW)).toBeNull();
    },
  );

  it("fails closed without a server secret", () => {
    expect(() => sealGoogleIntent(intent, "", NOW)).toThrow();
    expect(openGoogleIntent(sealGoogleIntent(intent, SECRET, NOW), "", NOW)).toBeNull();
  });
});

describe("needsGoogleSignUp", () => {
  it("holds an account Google made until its Terms are accepted", () => {
    expect(needsGoogleSignUp({ app_metadata: { provider: "google" } })).toBe(true);
    expect(
      needsGoogleSignUp({ app_metadata: { provider: "google", [TERMS_ACCEPTED_KEY]: true } }),
    ).toBe(false);
  });

  it("leaves an email account alone, Google linked or not", () => {
    expect(
      needsGoogleSignUp({ app_metadata: { provider: "email", providers: ["email", "google"] } }),
    ).toBe(false);
    expect(needsGoogleSignUp({ app_metadata: {} })).toBe(false);
    expect(needsGoogleSignUp(null)).toBe(false);
    expect(needsGoogleSignUp({ app_metadata: "google" })).toBe(false);
  });
});

describe("finishSignUpPath", () => {
  it("carries the intent to the completion step", () => {
    const path = new URL(
      finishSignUpPath({ role: "teacher", code: null, next: "/b/token123" }),
      "https://x.invalid",
    );
    expect(path.pathname).toBe("/auth/finish");
    expect(path.searchParams.get("role")).toBe("teacher");
    expect(path.searchParams.get("next")).toBe("/b/token123");
    expect(path.searchParams.has("code")).toBe(false);
  });

  it("leaves out the default next", () => {
    expect(finishSignUpPath({ role: null, code: "ABC123", next: "/author" })).toBe(
      "/auth/finish?code=ABC123",
    );
  });
});

describe("isInviteNext", () => {
  it("knows a class invite and a workspace invitation", () => {
    expect(isInviteNext("/c/abc")).toBe(true);
    expect(isInviteNext("/w/abc")).toBe(true);
    expect(isInviteNext("/b/abc")).toBe(false);
    expect(isInviteNext("/author")).toBe(false);
    expect(isInviteNext("/c")).toBe(false);
  });
});

describe("callbackFailure", () => {
  it("names a refused new account apart from every other failure", () => {
    expect(callbackFailure({ error_code: "signup_disabled" })).toBe("google-no-account");
    expect(callbackFailure({ error: "access_denied" })).toBe("google");
    expect(callbackFailure({})).toBe("google");
  });
});

describe("hasGoogleIdentity / canDisconnectGoogle", () => {
  const google = { provider: "google", identity_id: "g1" };
  const email = { provider: "email", identity_id: "e1" };

  it("sees a linked Google identity", () => {
    expect(hasGoogleIdentity([email, google])).toBe(true);
    expect(hasGoogleIdentity([email])).toBe(false);
  });

  it("refuses to disconnect Google when it is the only way to sign in", () => {
    expect(canDisconnectGoogle([google], false)).toBe(false);
  });

  it("allows it when an email and password identity remains", () => {
    expect(canDisconnectGoogle([email, google], false)).toBe(true);
  });

  it("refuses with nothing to disconnect", () => {
    expect(canDisconnectGoogle([email], false)).toBe(false);
  });

  it("refuses for the demo account", () => {
    expect(canDisconnectGoogle([email, google], true)).toBe(false);
  });
});
