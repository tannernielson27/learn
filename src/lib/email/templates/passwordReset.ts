/**
 * Two reset-password emails.
 *
 * `renderResetPasswordEmail` is the one the app sends (#686): "Forgot your password?" on the
 * sign-in page asks `sendSignInEmail` (src/lib/auth) for a recovery token, and this email carries
 * its `/auth/confirm` link, which lands on choosing a new password, and its one-time code.
 *
 * `renderPasswordResetTemplate` is Supabase Auth's own, for its public `/recover` endpoint, which
 * the app never calls but anyone with the publishable key can. It resets nothing: it points at the
 * sign-in page. Rendered to `supabase/templates/recovery.html`, which `supabase/config.toml` points
 * the local stack at and docs/05 §7.7 step 3 pastes into each hosted project; kept for one more
 * release (ADR 0021).
 */
import {
  renderEmail,
  renderEmailDocument,
  trustedHtml,
  type EmailLayout,
  type EmailText,
  type RenderedEmail,
} from "../layout";

/** Supabase fills this in with the project's Site URL, the app's canonical origin. */
const SIGN_IN = trustedHtml("{{ .SiteURL }}/sign-in");

export const PASSWORD_RESET_SUBJECT = "Reset your LeaRN password";

export function passwordResetEmail(signInLink: EmailText): EmailLayout {
  return {
    title: PASSWORD_RESET_SUBJECT,
    heading: "Reset your LeaRN password",
    paragraphs: [
      "On the sign-in page, choose Forgot your password? and we will email you a sign-in link. Once you are in, you can set a new password.",
    ],
    action: { label: "Go to sign in", href: signInLink, text: signInLink },
    notes: ["If you did not ask to reset your password, ignore this email. Nothing has changed."],
    footer:
      "Sent by LeaRN, an NCLEX practice app, because someone asked to reset the password for this address.",
  };
}

/** The contents of `supabase/templates/recovery.html`. */
export function renderPasswordResetTemplate(): string {
  return renderEmailDocument(passwordResetEmail(SIGN_IN));
}

const RESET_FOOTER =
  "Sent by LeaRN, an NCLEX practice app, because someone asked to reset the password for this address.";

/** The reset email the app sends: a link that lands on choosing a new password, and a code. */
export function resetPasswordEmail(link: string, code: string): EmailLayout {
  return {
    title: PASSWORD_RESET_SUBJECT,
    heading: "Reset your LeaRN password",
    paragraphs: ["Use the button below to sign in and choose a new password."],
    action: { label: "Choose a new password", href: link },
    code: { label: "Or enter this code on the page where you asked:", value: code },
    notes: [
      "The link and the code work once and expire in an hour. After that, choose Forgot your password? on the sign-in page again.",
      "If you did not ask to reset your password, ignore this email. Your password has not changed.",
    ],
    footer: RESET_FOOTER,
  };
}

/** Both parts. Throws if `link` is not an http(s) address. */
export function renderResetPasswordEmail(link: string, code: string): RenderedEmail {
  return renderEmail(resetPasswordEmail(link, code));
}
