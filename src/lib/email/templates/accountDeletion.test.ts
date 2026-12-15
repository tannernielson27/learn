import { describe, expect, it } from "vitest";
import {
  accountDeletionEmail,
  accountDeletionIdempotencyKey,
  renderAccountDeletionEmail,
  type AccountDeletionEmailKind,
} from "./accountDeletion";

const AFTER = new Date("2026-12-17T15:30:00Z");
const LINK = "https://learn.example/account/delete";
const KINDS: AccountDeletionEmailKind[] = [
  "account_deletion_requested",
  "account_deletion_reminder",
  "account_deleted",
];

describe("the account deletion emails", () => {
  it.each(KINDS)("%s has an HTML and a plain-text part", (kind) => {
    const email = renderAccountDeletionEmail(kind, AFTER, LINK);
    expect(email.html).toMatch(/^<!doctype html>/);
    expect(email.html).toContain(`<title>${email.subject}</title>`);
    expect(email.text).not.toMatch(/<[a-z!/]/i);
    expect(email.text).not.toMatch(/\p{Extended_Pictographic}/u);
    expect(email.text).not.toMatch(/instructor|organi[sz]ation|\borg\b/i);
  });

  it("says the day, and how to cancel, when it is asked for", () => {
    const email = renderAccountDeletionEmail("account_deletion_requested", AFTER, LINK);
    expect(email.subject).toBe("Your LeaRN account will be deleted");
    expect(email.text).toMatch(/locked now, and it will be deleted on 17 December 2026/);
    expect(email.text).toContain(`Cancel the deletion: ${LINK}`);
    expect(email.html).toContain(">Cancel the deletion</a>");
  });

  it("reminds 2 days before", () => {
    const email = renderAccountDeletionEmail("account_deletion_reminder", AFTER, LINK);
    expect(email.subject).toBe("Your LeaRN account is deleted in 2 days");
    expect(email.text).toMatch(/deleted on 17 December 2026/);
    expect(email.text).toContain(`Cancel the deletion: ${LINK}`);
  });

  it("says it is done, with nothing to open", () => {
    const email = renderAccountDeletionEmail("account_deleted", AFTER, LINK);
    expect(email.subject).toBe("Your LeaRN account has been deleted");
    expect(email.text).not.toContain(LINK);
    expect(email.html).not.toContain(LINK);
    expect(accountDeletionEmail("account_deleted", AFTER, LINK).action).toBeUndefined();
  });

  it("refuses a link that is not http(s)", () => {
    expect(() =>
      renderAccountDeletionEmail("account_deletion_requested", AFTER, "javascript:alert(1)"),
    ).toThrow();
  });

  it("keys each notice by account and day", () => {
    expect(accountDeletionIdempotencyKey("account_deletion_reminder", "p1", AFTER)).toBe(
      "account_deletion_reminder:p1:2026-12-17",
    );
  });
});
