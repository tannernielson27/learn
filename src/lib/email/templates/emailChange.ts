/**
 * The three emails of a sign-in email change (#704, ADR 0022 §3), all sent by the app's mailer
 * through `sendEmailChange` and `sendEmailChangedNotice` (src/lib/auth/emailChange.ts):
 *
 * - **To the current address:** confirm the change, naming the new address so a change the owner
 *   did not ask for is plain to see.
 * - **To the new address:** confirm it is yours.
 * - **To the old address, once both links are opened:** the sign-in email was changed, and what to
 *   do if it was not you.
 *
 * Plain and short, like the other auth emails. The links land on `/auth/confirm`, which spends
 * nothing until its button is pressed (#305). No code: an address change is confirmed by link only.
 */
import { renderEmail, type EmailLayout, type RenderedEmail } from "../layout";
import { SUPPORT_ADDRESS } from "./accessReminder";

export const EMAIL_CHANGE_CURRENT_SUBJECT = "Confirm the change to your LeaRN sign-in email";
export const EMAIL_CHANGE_NEW_SUBJECT = "Confirm your new LeaRN sign-in email";
export const EMAIL_CHANGED_SUBJECT = "Your LeaRN sign-in email was changed";

const EXPIRY =
  "The link works once and expires in an hour. The change happens only when the links sent to both addresses have been opened.";

/** To the address the account signs in with now. */
export function emailChangeCurrentEmail(link: string, newEmail: string): EmailLayout {
  return {
    title: EMAIL_CHANGE_CURRENT_SUBJECT,
    heading: "Confirm the change to your sign-in email",
    paragraphs: [
      `Someone signed in to your LeaRN account asked to change its sign-in email to ${newEmail}. Use the button below to confirm.`,
    ],
    action: { label: "Confirm the change", href: link },
    notes: [
      EXPIRY,
      `If you did not ask for this, do not open the link, change your password, and write to ${SUPPORT_ADDRESS}.`,
    ],
    footer:
      "Sent by LeaRN, an NCLEX practice app, because someone asked to change the sign-in email of the account at this address.",
  };
}

/** To the address the account is moving to. */
export function emailChangeNewEmail(link: string): EmailLayout {
  return {
    title: EMAIL_CHANGE_NEW_SUBJECT,
    heading: "Confirm your new sign-in email",
    paragraphs: [
      "Someone asked to use this address to sign in to LeaRN. Use the button below to confirm it is yours.",
    ],
    action: { label: "Confirm this address", href: link },
    notes: [EXPIRY, "If you did not ask for this, ignore this email. Nothing will change."],
    footer:
      "Sent by LeaRN, an NCLEX practice app, because someone entered this address as a new sign-in email.",
  };
}

/** To the old address, once the change is done. */
export function emailChangedEmail(newEmail: string): EmailLayout {
  return {
    title: EMAIL_CHANGED_SUBJECT,
    heading: "Your sign-in email was changed",
    paragraphs: [
      `Your LeaRN account now signs in with ${newEmail}. This address no longer signs in to it.`,
      `If you did not make this change, write to ${SUPPORT_ADDRESS} straight away from this address.`,
    ],
    footer:
      "Sent by LeaRN, an NCLEX practice app, because the sign-in email of the account at this address was changed.",
  };
}

/** Both parts. Throws if `link` is not an http(s) address. */
export function renderEmailChangeCurrentEmail(link: string, newEmail: string): RenderedEmail {
  return renderEmail(emailChangeCurrentEmail(link, newEmail));
}

/** Both parts. Throws if `link` is not an http(s) address. */
export function renderEmailChangeNewEmail(link: string): RenderedEmail {
  return renderEmail(emailChangeNewEmail(link));
}

export function renderEmailChangedEmail(newEmail: string): RenderedEmail {
  return renderEmail(emailChangedEmail(newEmail));
}
