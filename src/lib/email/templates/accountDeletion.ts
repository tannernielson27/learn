/**
 * The three emails about deleting one's own account (#708): when it is asked for, about 2 days
 * before, and when it is done. Kinds `account_deletion_requested`, `account_deletion_reminder`
 * and `account_deleted`, all required (`REQUIRED_EMAIL_KINDS`): no setting turns them off.
 *
 * The only dynamic values are the day and, in the first two, the link to the account page, which
 * the layout escapes. No name is in them: nothing a person typed reaches these emails.
 *
 * Pure: no Next, no Supabase, no environment.
 */
import { deletionDayWords } from "@/lib/account/deletion";
import { renderEmailDocument, type EmailLayout } from "../layout";

export type AccountDeletionEmailKind =
  "account_deletion_requested" | "account_deletion_reminder" | "account_deleted";

export interface RenderedAccountDeletionEmail {
  subject: string;
  text: string;
  html: string;
}

const FOOTER = "Sent by LeaRN, an NCLEX practice app, about your own account.";
const BUTTON = "Cancel the deletion";
const NOT_YOU = "If you did not ask for this, sign in and cancel it, then change your password.";

interface Copy {
  subject: string;
  heading: string;
  paragraphs: string[];
  action: boolean;
  notes: string[];
}

function copyFor(kind: AccountDeletionEmailKind, day: string): Copy {
  switch (kind) {
    case "account_deletion_requested":
      return {
        subject: "Your LeaRN account will be deleted",
        heading: "Your account is set to be deleted",
        paragraphs: [
          `You asked to delete your LeaRN account. It is locked now, and it will be deleted on ${day}.`,
          "Until then you can sign in and cancel, and everything comes back as it was. We will email you again about 2 days before.",
        ],
        action: true,
        notes: [NOT_YOU],
      };
    case "account_deletion_reminder":
      return {
        subject: "Your LeaRN account is deleted in 2 days",
        heading: "Your account is deleted soon",
        paragraphs: [
          `Your LeaRN account will be deleted on ${day}. After that it cannot be brought back.`,
          "To keep it, sign in and cancel the deletion before then.",
        ],
        action: true,
        notes: [NOT_YOU],
      };
    case "account_deleted":
      return {
        subject: "Your LeaRN account has been deleted",
        heading: "Your account has been deleted",
        paragraphs: [
          "Your LeaRN account has been deleted, as you asked. Your name, email address and sign-in are gone.",
          "You can make a new account with this address at any time.",
        ],
        action: false,
        notes: ["This is the last email LeaRN sends about this account."],
      };
  }
}

function layoutFor(kind: AccountDeletionEmailKind, day: string, link: string): EmailLayout {
  const copy = copyFor(kind, day);
  return {
    title: copy.subject,
    heading: copy.heading,
    paragraphs: copy.paragraphs,
    ...(copy.action ? { action: { label: BUTTON, href: link } } : {}),
    notes: copy.notes,
    footer: FOOTER,
  };
}

/** The HTML part's layout, for a preview that renders it inside a page. */
export function accountDeletionEmail(
  kind: AccountDeletionEmailKind,
  deleteAfter: Date,
  link: string,
): EmailLayout {
  return layoutFor(kind, deletionDayWords(deleteAfter), link);
}

/**
 * Both parts. `link` is the account page's delete screen on the canonical origin; the done notice
 * has no link. Throws if a link it uses is not an http(s) address, so a bad link is never mailed.
 */
export function renderAccountDeletionEmail(
  kind: AccountDeletionEmailKind,
  deleteAfter: Date,
  link: string,
): RenderedAccountDeletionEmail {
  const day = deletionDayWords(deleteAfter);
  const copy = copyFor(kind, day);
  const html = renderEmailDocument(layoutFor(kind, day, link));
  const text = [
    copy.heading,
    "",
    ...copy.paragraphs.flatMap((line) => [line, ""]),
    ...(copy.action ? [`${BUTTON}: ${link}`, ""] : []),
    ...copy.notes.flatMap((line) => [line, ""]),
    FOOTER,
    "",
  ].join("\n");
  return { subject: copy.subject, html, text };
}

/** Resend's de-duplication key: one of each notice per account and day. */
export function accountDeletionIdempotencyKey(
  kind: AccountDeletionEmailKind,
  profileId: string,
  deleteAfter: Date,
): string {
  return `${kind}:${profileId}:${deleteAfter.toISOString().slice(0, 10)}`;
}
