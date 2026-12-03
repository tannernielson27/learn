import { describe, expect, it } from "vitest";
import { ownerAccountLinkEmail, renderOwnerAccountLinkEmail } from "./ownerAccountLink";

const LINK = "https://learn.example/auth/confirm?next=%2Fauthor&token_hash=abc&type=email";

describe("the owner's sign-in link and password reset emails", () => {
  it("says what a sign-in link is, with the link in both parts", () => {
    const email = renderOwnerAccountLinkEmail("sign_in", LINK);
    expect(email.subject).toBe("Your LeaRN sign-in link");
    expect(email.text).toContain("Sign in to LeaRN: " + LINK);
    expect(email.html).toContain(LINK.replace(/&/g, "&amp;"));
    expect(email.text).toContain("expires in an hour");
  });

  it("says a reset asks for a new password and the old one works until then", () => {
    const email = renderOwnerAccountLinkEmail("reset", LINK);
    expect(email.subject).toBe("Choose a new LeaRN password");
    expect(email.text).toContain("choose a new password");
    expect(email.text).toContain("Your old password works until you do.");
  });

  it("gives the preview the same layout", () => {
    const layout = ownerAccountLinkEmail("reset", LINK);
    expect(layout.action?.href).toBe(LINK);
    expect(layout.heading).toBe("Choose a new password");
  });

  it("refuses a link that is not http(s), so a bad link is never mailed", () => {
    expect(() => renderOwnerAccountLinkEmail("sign_in", "javascript:alert(1)")).toThrow();
  });

  it("has no emoji", () => {
    const email = renderOwnerAccountLinkEmail("sign_in", LINK);
    expect(email.text).not.toMatch(/\p{Extended_Pictographic}/u);
  });
});
