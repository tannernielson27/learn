/**
 * The sign-in link and the password reset a platform owner sends from a person's row on the
 * People page (#688, ADR 0021 §1). Sent by the app (`sendOwnerAccountLink` in src/lib/owner) as
 * kind `sign_in` or `reset`, never by Supabase Auth.
 *
 * The only dynamic value is the link, and the layout escapes it.
 *
 * Pure: no Next, no Supabase, no environment.
 */
import { renderEmailDocument, type EmailLayout } from "../layout";

export type AccountLinkKind = "sign_in" | "reset";

export interface RenderedAccountLink {
  subject: string;
  text: string;
  html: string;
}

interface Wording {
  subject: string;
  heading: string;
  paragraph: string;
  button: string;
}

const WORDING: Record<AccountLinkKind, Wording> = {
  sign_in: {
    subject: "Your LeaRN sign-in link",
    heading: "Sign in to LeaRN",
    paragraph: "The LeaRN team sent you this link. Open it to sign in.",
    button: "Sign in to LeaRN",
  },
  reset: {
    subject: "Choose a new LeaRN password",
    heading: "Choose a new password",
    paragraph:
      "The LeaRN team sent you this link. Open it to sign in, then choose a new password. Your old password works until you do.",
    button: "Sign in and choose a password",
  },
};

const NOTES = [
  "The link works once and expires in an hour. If it has expired, go to the LeaRN sign-in page and ask for a sign-in link with this address.",
  "If you were not expecting this, you can ignore this email. Nothing changes until the link is used.",
] as const;

const FOOTER =
  "Sent by LeaRN, an NCLEX practice app, because the LeaRN team sent it to this address.";

/** The HTML part's layout, for a preview that renders it inside a page. */
export function ownerAccountLinkEmail(kind: AccountLinkKind, link: string): EmailLayout {
  const words = WORDING[kind];
  return {
    title: words.subject,
    heading: words.heading,
    paragraphs: [words.paragraph],
    action: { label: words.button, href: link },
    notes: NOTES,
    footer: FOOTER,
  };
}

/** Both parts. Throws if `link` is not an http(s) address, so a bad link is never mailed. */
export function renderOwnerAccountLinkEmail(
  kind: AccountLinkKind,
  link: string,
): RenderedAccountLink {
  const words = WORDING[kind];
  const html = renderEmailDocument(ownerAccountLinkEmail(kind, link));
  const text = [
    words.heading,
    "",
    words.paragraph,
    "",
    `${words.button}: ${link}`,
    "",
    ...NOTES.flatMap((line) => [line, ""]),
    FOOTER,
    "",
  ].join("\n");
  return { subject: words.subject, html, text };
}
