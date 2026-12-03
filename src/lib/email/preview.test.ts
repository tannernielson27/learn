import { describe, expect, it } from "vitest";
import { EMAIL_PREVIEWS } from "./preview";

function preview(id: (typeof EMAIL_PREVIEWS)[number]["id"]) {
  const found = EMAIL_PREVIEWS.find((candidate) => candidate.id === id);
  expect(found).toBeDefined();
  return found!;
}

describe("the email preview samples", () => {
  it("covers every message LeaRN sends: sign-in, reset, class invite, welcomes, invitation and reminders", () => {
    expect(EMAIL_PREVIEWS.map((p) => p.id)).toEqual([
      "magic-link",
      "password-reset",
      "class-invite",
      "welcome-student",
      "welcome-teacher",
      "workspace-invite",
      "owner-invite-shared",
      "owner-invite-own",
      "owner-sign-in-link",
      "owner-password-reset",
      "owner-digest",
      "free-access-given",
      "program-given",
      "free-access-ended",
      "reminder-opened",
      "reminder-closing-soon",
      "email-change-current",
      "email-change-new",
      "email-changed",
    ]);
  });

  it("shows the three emails of a sign-in email change (#704)", () => {
    const current = preview("email-change-current");
    expect(current.text).toContain("type=email_change");
    expect(current.text).toContain("new.address@learn.example");
    expect(preview("email-change-new").text).toContain("type=email_change");
    const changed = preview("email-changed");
    expect(changed.subject).toBe("Your LeaRN sign-in email was changed");
    expect(changed.text).toContain("support@learnursing.app");
  });

  it("renders each body with sample data, escaped, and no Supabase placeholder left", () => {
    for (const p of EMAIL_PREVIEWS) {
      expect(p.bodyHtml).toMatch(/^<table role="presentation"/);
      expect(p.bodyHtml).not.toContain("{{");
      expect(p.bodyHtml).not.toContain("http://");
      expect(p.bodyHtml).not.toMatch(/<html|<body|<script/i);
    }
    const opened = preview("reminder-opened");
    // The sample title carries an ampersand, so the preview shows the escaping at work.
    expect(opened.bodyHtml).toContain("Heart failure &amp; fluid balance");
    expect(opened.bodyHtml).toContain("For NURS 301 Adult Health.");
  });

  it("gives every message its plain-text part, the auth emails' with the link and the code (#686)", () => {
    for (const id of ["magic-link", "password-reset", "class-invite"] as const) {
      const auth = preview(id);
      expect(auth.text).toContain("https://learn.example/auth/confirm?next=");
      expect(auth.text).toContain("token_hash=sample-token-hash&type=email");
      expect(auth.text).toContain("482913");
      expect(auth.bodyHtml).toContain("482913");
    }
    expect(preview("password-reset").text).toContain("next=%2Faccount%2Fpassword");
    expect(preview("class-invite").subject).toBe("Join your class on LeaRN");
    const opened = preview("reminder-opened");
    const closing = preview("reminder-closing-soon");
    expect(opened.text).toContain("Heart failure & fluid balance is open in LeaRN.");
    expect(opened.text).toContain("https://learn.example/learn/assignments/");
    expect(closing.text).toContain("closes tomorrow at 17:00 MDT");
    expect(closing.subject).toBe("Week 5: Heart failure & fluid balance closes tomorrow at 17:00");
  });

  it("shows the welcome email for each role, landing where that role starts", () => {
    const student = preview("welcome-student");
    const teacher = preview("welcome-teacher");
    expect(student.subject).toBe("Welcome to LeaRN: confirm your email address");
    expect(student.text).toContain(
      "https://learn.example/auth/confirm?next=%2Flearn&token_hash=sample-token-hash&type=email",
    );
    expect(teacher.text).toContain("next=%2Fauthor&");
    expect(student.bodyHtml).toContain("Confirm my email address");
    expect(teacher.bodyHtml).toContain("create a class");
  });

  it("shows the owner's invitation for both destinations, landing on the library", () => {
    const shared = preview("owner-invite-shared");
    const own = preview("owner-invite-own");
    expect(shared.subject).toBe("You have been added to LeaRN");
    expect(shared.text).toContain("teacher in the shared LeaRN workspace");
    expect(own.text).toContain("workspace of your own");
    expect(own.text).toContain("next=%2Fauthor&");
    expect(own.bodyHtml).toContain("Sign in and choose a password");
  });

  it("shows the workspace invitation, with its sample name escaped and out of the subject", () => {
    const invite = preview("workspace-invite");
    expect(invite.name).toBe("Workspace invitation");
    expect(invite.subject).toBe("You are invited to teach in a LeaRN workspace");
    expect(invite.bodyHtml).toContain("Accept the invitation");
    expect(invite.bodyHtml).toContain("&quot;Adult Health &amp; &quot;Pharm&quot; team&quot;");
    expect(invite.text).toContain(`"Adult Health & "Pharm" team"`);
    expect(invite.text).toContain("ada.lovelace@learn.example invited you");
    expect(invite.text).toContain("https://learn.example/w/sample-invite-token-0123456789ab");
  });

  it("shows free access given, a Program given and free access ended, with no price (#689)", () => {
    const given = preview("free-access-given");
    expect(given.subject).toBe("Your LeaRN workspace has free access");
    expect(given.text).toContain("Your free access lasts through 31 May 2027.");
    expect(given.text).toContain("https://learn.example/sign-in?next=%2Fauthor%2Fworkspace");
    expect(preview("program-given").text).toContain("for up to 40 teachers");
    expect(preview("free-access-ended").subject).toBe(
      "Your LeaRN workspace's free access has ended",
    );
    for (const id of ["free-access-given", "program-given", "free-access-ended"] as const) {
      expect(preview(id).text).not.toMatch(/\$|beta|grandfather/i);
    }
  });
});
