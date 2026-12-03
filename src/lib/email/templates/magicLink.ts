/**
 * The sign-in email. Since #686 the app sends it itself (`sendSignInEmail` in src/lib/auth), with
 * both parts, through the app mailer: `renderSignInEmail`.
 *
 * The same layout is also rendered to `supabase/templates/magic_link.html` with Supabase's
 * placeholders. The app no longer asks Supabase Auth to send any email; that file stays for one
 * release as the fallback the hosted projects still hold (ADR 0021, docs/05 §7.7), then goes.
 * `magicLink.test.ts` fails when the committed file and this module disagree.
 */
import {
  renderEmail,
  renderEmailDocument,
  trustedHtml,
  type EmailLayout,
  type EmailText,
  type RenderedEmail,
} from "../layout";

/**
 * The fallback template's placeholders: Supabase fills these in when it sends. The link sends a `token_hash` to `/auth/confirm` (the
 * redirect the app asks for), so it works on a phone the link was not requested from. Keep it
 * exactly as it is: e2e/mailbox.ts finds the link by its `/auth/confirm` path.
 */
const HREF = trustedHtml("{{ .RedirectTo }}&token_hash={{ .TokenHash }}&type=email");
const HREF_TEXT = trustedHtml("{{ .RedirectTo }}&amp;token_hash={{ .TokenHash }}&amp;type=email");
/** The one-time code for the same sign-in (#306): typed on the device that asked for the email. */
const CODE = trustedHtml("{{ .Token }}");

/** What the preview shows in place of a real code. */
export const SAMPLE_SIGN_IN_CODE = "482913";

export const MAGIC_LINK_SUBJECT = "Sign in to LeaRN";

/**
 * The sign-in email around `link` and `code`: Supabase's placeholders, or samples for the preview.
 */
export function magicLinkEmail(
  link: EmailText,
  linkText: EmailText = link,
  code: EmailText = SAMPLE_SIGN_IN_CODE,
): EmailLayout {
  return {
    title: MAGIC_LINK_SUBJECT,
    heading: "Sign in to LeaRN",
    paragraphs: ["Use the button below to sign in."],
    action: { label: "Sign in", href: link, text: linkText },
    code: { label: "Or enter this code on the page where you asked to sign in:", value: code },
    notes: [
      "The link and the code work once and expire in an hour. The link signs in the device that opens it; the code signs in the device you type it on. After that, ask for a new email on the sign-in page.",
      "If you did not ask to sign in, ignore this email. Nobody can sign in without the link or the code.",
    ],
    footer:
      "Sent by LeaRN, an NCLEX practice app, because someone entered this address on its sign-in page.",
  };
}

/** The contents of `supabase/templates/magic_link.html`. */
export function renderMagicLinkTemplate(): string {
  return renderEmailDocument(magicLinkEmail(HREF, HREF_TEXT, CODE));
}

/**
 * The sign-in email the app sends (#686): the `/auth/confirm` link and the one-time code from the
 * same `generateLink` call. Throws if `link` is not an http(s) address.
 */
export function renderSignInEmail(link: string, code: string): RenderedEmail {
  return renderEmail(magicLinkEmail(link, link, code));
}
