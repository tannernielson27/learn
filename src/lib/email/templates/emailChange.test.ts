// #704: the three emails of a sign-in email change.
import { describe, expect, it } from "vitest";
import {
  EMAIL_CHANGE_CURRENT_SUBJECT,
  EMAIL_CHANGE_NEW_SUBJECT,
  EMAIL_CHANGED_SUBJECT,
  renderEmailChangeCurrentEmail,
  renderEmailChangedEmail,
  renderEmailChangeNewEmail,
} from "./emailChange";

const LINK =
  "https://learn.example/auth/confirm?next=%2Faccount&token_hash=abc123&type=email_change";
const NEW = "new.address@learn.example";

function followsTheRules(email: { html: string; text: string }) {
  expect(email.html).toContain('<html lang="en">');
  expect(email.html).not.toMatch(/<img|\ssrc=|<link|<style|<script|<!--|\{\{/i);
  expect(email.html).not.toMatch(/\p{Extended_Pictographic}/u);
  expect(email.text).not.toMatch(/<[a-z]/i);
}

describe("the email to the current address", () => {
  const email = renderEmailChangeCurrentEmail(LINK, NEW);

  it("names the new address, carries the link, and says what to do if it was not them", () => {
    expect(email.subject).toBe(EMAIL_CHANGE_CURRENT_SUBJECT);
    expect(email.text).toContain(NEW);
    expect(email.text).toContain(`Confirm the change: ${LINK}`);
    expect(email.text).toContain("support@learnursing.app");
    expect(email.html).toContain("type=email_change");
    followsTheRules(email);
  });

  it("escapes the address it names and refuses a link that is not a web address", () => {
    expect(renderEmailChangeCurrentEmail(LINK, "<b>x</b>@a.example").html).not.toContain("<b>");
    expect(() => renderEmailChangeCurrentEmail("javascript:alert(1)", NEW)).toThrow();
  });
});

describe("the email to the new address", () => {
  const email = renderEmailChangeNewEmail(LINK);

  it("carries the link and says nothing changes if it was not asked for", () => {
    expect(email.subject).toBe(EMAIL_CHANGE_NEW_SUBJECT);
    expect(email.text).toContain(`Confirm this address: ${LINK}`);
    expect(email.text).toContain("Nothing will change.");
    expect(email.text).toContain("both addresses");
    followsTheRules(email);
  });
});

describe("the notice to the old address", () => {
  const email = renderEmailChangedEmail(NEW);

  it("says the sign-in email changed, to what, and to write to support if it was not them", () => {
    expect(email.subject).toBe(EMAIL_CHANGED_SUBJECT);
    expect(email.text).toContain(`now signs in with ${NEW}`);
    expect(email.text).toMatch(/did not make this change, write to support@learnursing\.app/);
    expect(email.html).not.toContain("<a href");
    followsTheRules(email);
  });
});
