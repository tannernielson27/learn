import { describe, expect, it } from "vitest";
import { renderEmailBody } from "../layout";
import { OWNER_INVITE_SUBJECT, ownerInviteEmail, renderOwnerInviteEmail } from "./ownerInvite";

const LINK =
  "https://learn.example/auth/confirm?next=%2Fauthor&token_hash=sample-token-hash&type=email";
const HOSTILE_LINK = `https://learn.example/auth/confirm?next=%2Fauthor&token_hash=a"><script>alert('x')</script>&type=email`;

describe("the owner invitation email", () => {
  it.each(["shared_workspace_teacher", "own_workspace_free"] as const)(
    "renders the %s variant with an HTML and a plain-text part",
    (destination) => {
      const email = renderOwnerInviteEmail(destination, LINK);
      expect(email.subject).toBe(OWNER_INVITE_SUBJECT);
      expect(email.html).toMatch(/^<!doctype html>/);
      expect(email.html).toContain(`<title>${OWNER_INVITE_SUBJECT}</title>`);
      expect(email.html).toContain(">Sign in and choose a password</a>");
      expect(email.text).not.toMatch(/<[a-z!/]/i);
      expect(email.text).toContain(`Sign in and choose a password: ${LINK}`);
      expect(email.text).toMatch(/^You are a teacher on LeaRN\n/);
    },
  );

  it("says where they have been added", () => {
    expect(renderOwnerInviteEmail("shared_workspace_teacher", LINK).text).toMatch(
      /teacher in the shared LeaRN workspace/,
    );
    expect(renderOwnerInviteEmail("own_workspace_free", LINK).text).toMatch(
      /workspace of your own, as a teacher, with free access/,
    );
    expect(renderOwnerInviteEmail("own_workspace_free", LINK).text).not.toMatch(/shared/);
  });

  it("uses the glossary's words and no emoji", () => {
    for (const destination of ["shared_workspace_teacher", "own_workspace_free"] as const) {
      const { text } = renderOwnerInviteEmail(destination, LINK);
      expect(text).not.toMatch(/instructor|organi[sz]ation|\borg\b|item bank/i);
      expect(text).not.toMatch(/\p{Extended_Pictographic}/u);
    }
  });

  it("escapes the link in the HTML part", () => {
    const { html } = renderOwnerInviteEmail("shared_workspace_teacher", HOSTILE_LINK);
    expect(html).not.toContain("<script>");
    expect(html).toContain("token_hash=a&quot;&gt;&lt;script&gt;");
  });

  it("refuses a link that is not a web address rather than mailing it", () => {
    expect(() => renderOwnerInviteEmail("own_workspace_free", "javascript:alert(1)")).toThrow(
      /https:\/\//,
    );
  });

  it("gives the preview the same body as the email", () => {
    const body = renderEmailBody(ownerInviteEmail("own_workspace_free", LINK));
    expect(renderOwnerInviteEmail("own_workspace_free", LINK).html).toContain(body);
  });
});
