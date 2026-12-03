/**
 * The class invite email (#205, #686): what someone gets after typing their address on a class's
 * invite page. Sent by the app (`sendClassInviteEmail` in src/lib/auth), with the `/auth/confirm`
 * link and the one-time code from one `generateLink` call.
 *
 * Nothing a person typed reaches it, not even the class's name: the link says where it goes.
 *
 * Pure: no Next, no Supabase, no environment.
 */
import { renderEmail, type EmailLayout, type RenderedEmail } from "../layout";

export const CLASS_INVITE_SUBJECT = "Join your class on LeaRN";

export function classInviteEmail(link: string, code: string): EmailLayout {
  return {
    title: CLASS_INVITE_SUBJECT,
    heading: "Join your class on LeaRN",
    paragraphs: ["Use the button below to sign in and join the class your teacher invited you to."],
    action: { label: "Join the class", href: link },
    code: { label: "Or enter this code on the invite page where you asked:", value: code },
    notes: [
      "The link and the code work once and expire in an hour. After that, open the invite link again and ask for a new email.",
      "If you did not ask to join a class on LeaRN, ignore this email. Nobody can sign in without the link or the code.",
    ],
    footer:
      "Sent by LeaRN, an NCLEX practice app, because someone entered this address on a class invite page.",
  };
}

/** Both parts. Throws if `link` is not an http(s) address. */
export function renderClassInviteEmail(link: string, code: string): RenderedEmail {
  return renderEmail(classInviteEmail(link, code));
}
