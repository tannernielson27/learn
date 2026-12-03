// #686: the sign-in, password reset and class invite emails, rendered and sent by the app.
import { describe, expect, it } from "vitest";
import { renderEmailText } from "../layout";
import { renderClassInviteEmail, CLASS_INVITE_SUBJECT } from "./classInvite";
import { MAGIC_LINK_SUBJECT, magicLinkEmail, renderSignInEmail } from "./magicLink";
import { PASSWORD_RESET_SUBJECT, renderResetPasswordEmail } from "./passwordReset";

const LINK = "https://learn.example/auth/confirm?next=%2Fauthor&token_hash=abc123&type=email";
const CODE = "482913";

// The expressions e2e/mailbox.ts runs on the HTML part.
const LINK_IN_BODY = /https?:\/\/[^\s"'<>]+\/auth\/confirm\?[^\s"'<>]+/;
const CODE_IN_BODY = /monospace[^>]*>\s*(\d{6,10})\s*</;

const RENDERERS = [
  ["sign-in", renderSignInEmail, MAGIC_LINK_SUBJECT],
  ["password reset", renderResetPasswordEmail, PASSWORD_RESET_SUBJECT],
  ["class invite", renderClassInviteEmail, CLASS_INVITE_SUBJECT],
] as const;

describe.each(RENDERERS)("the %s email", (_name, render, subject) => {
  const email = render(LINK, CODE);

  it("has its subject, and both parts carry the link and the code", () => {
    expect(email.subject).toBe(subject);
    expect(email.text).toContain(LINK);
    expect(email.text).toContain(CODE);
    expect(email.html).toContain(
      'href="https://learn.example/auth/confirm?next=%2Fauthor&amp;token_hash=abc123&amp;type=email"',
    );
  });

  it("gives e2e/mailbox.ts the whole link and the code", () => {
    expect(email.html.match(LINK_IN_BODY)?.[0].replace(/&amp;/g, "&")).toBe(LINK);
    expect(email.html.match(CODE_IN_BODY)?.[1]).toBe(CODE);
  });

  it("follows the email rules: lang, presentation tables, nothing remote, no emoji", () => {
    expect(email.html).toContain('<html lang="en">');
    expect(email.html).not.toMatch(/<img|\ssrc=|<link|<style|<script|<!--|\{\{/i);
    expect(email.html).not.toMatch(/\p{Extended_Pictographic}/u);
    expect(email.text).not.toMatch(/<[a-z]/i);
  });

  it("refuses a link that is not a web address, so a bad link is never mailed", () => {
    expect(() => render("javascript:alert(1)", CODE)).toThrow();
  });

  it("escapes what it is given", () => {
    const odd = render(`${LINK}&x="<b>"`, "<b>1</b>");
    expect(odd.html).not.toContain("<b>");
  });
});

describe("the reset email", () => {
  it("says what it does and that nothing changed if it was not asked for", () => {
    const { text } = renderResetPasswordEmail(LINK, CODE);
    expect(text).toContain("Choose a new password");
    expect(text).toMatch(/did not ask to reset your password/);
  });
});

describe("renderEmailText", () => {
  it("lays out heading, paragraphs, link, code, notes and footer as plain text", () => {
    const text = renderEmailText(magicLinkEmail(LINK, LINK, CODE));
    expect(text.split("\n")[0]).toBe("Sign in to LeaRN");
    expect(text).toContain(`Sign in: ${LINK}`);
    expect(text).toContain(`Or enter this code on the page where you asked to sign in: ${CODE}`);
    expect(text.trimEnd().endsWith("sign-in page.")).toBe(true);
  });
});
