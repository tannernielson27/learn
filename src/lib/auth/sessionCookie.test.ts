import { describe, expect, it } from "vitest";
import { looksSignedIn } from "./sessionCookie";

describe("looksSignedIn (2026-12 compute pass)", () => {
  it("sees the Supabase session cookie, whole or in chunks, hosted or local", () => {
    for (const cookie of [
      "sb-vauokqoyvewtzubqajgh-auth-token=base64-abc",
      "theme=dark; sb-vauokqoyvewtzubqajgh-auth-token.0=base64-abc; sb-vauokqoyvewtzubqajgh-auth-token.1=def",
      "sb-127-auth-token=base64-abc",
    ]) {
      expect(looksSignedIn(cookie), cookie).toBe(true);
    }
  });

  it("sees nothing in an empty jar, a cleared cookie, or anyone else's cookie", () => {
    for (const cookie of [
      "",
      "sb-vauokqoyvewtzubqajgh-auth-token=",
      "sb-vauokqoyvewtzubqajgh-auth-token-code-verifier=abc",
      "learn_device_session=abc; theme=dark",
      "xsb-ref-auth-token=abc",
    ]) {
      expect(looksSignedIn(cookie), cookie).toBe(false);
    }
  });
});
