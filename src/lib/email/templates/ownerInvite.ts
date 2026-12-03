/**
 * The email a person gets when a platform owner adds them on the People page (#687, ADR 0021):
 * "you are a teacher on LeaRN, sign in and choose a password". Sent by the app
 * (`sendOwnerInviteEmail` in src/lib/owner) as kind `owner_invite`, never by Supabase Auth.
 *
 * The only dynamic value is the link, and the layout escapes it. The name the owner typed is not
 * in it: nothing a person typed reaches this email, as with the welcome email.
 *
 * Pure: no Next, no Supabase, no environment.
 */
import type { Destination } from "@/lib/owner/addPersonState";
import { renderEmailDocument, type EmailLayout } from "../layout";

export const OWNER_INVITE_SUBJECT = "You have been added to LeaRN";

export interface RenderedOwnerInvite {
  subject: string;
  text: string;
  html: string;
}

const HEADING = "You are a teacher on LeaRN";
const BUTTON = "Sign in and choose a password";
const FOOTER = "Sent by LeaRN, an NCLEX practice app, because the LeaRN team added this address.";

const WHERE: Record<Destination, string> = {
  shared_workspace_teacher: "You have been added as a teacher in the shared LeaRN workspace.",
  own_workspace_free:
    "You have been given a LeaRN workspace of your own, as a teacher, with free access.",
};

const NEXT =
  "Open the link to sign in, then choose a password. After that, create a quiz or import the sample to start.";

const NOTES = [
  "The link works once and expires in an hour. If it has expired, go to the LeaRN sign-in page and ask for a sign-in link with this address.",
  "If you were not expecting this, you can ignore this email.",
] as const;

function layoutFor(destination: Destination, link: string): EmailLayout {
  return {
    title: OWNER_INVITE_SUBJECT,
    heading: HEADING,
    paragraphs: [WHERE[destination], NEXT],
    action: { label: BUTTON, href: link },
    notes: NOTES,
    footer: FOOTER,
  };
}

/** The HTML part's layout, for a preview that renders it inside a page. */
export function ownerInviteEmail(destination: Destination, link: string): EmailLayout {
  return layoutFor(destination, link);
}

/** Both parts. Throws if `link` is not an http(s) address, so a bad link is never mailed. */
export function renderOwnerInviteEmail(
  destination: Destination,
  link: string,
): RenderedOwnerInvite {
  const html = renderEmailDocument(layoutFor(destination, link));
  const text = [
    HEADING,
    "",
    WHERE[destination],
    "",
    NEXT,
    "",
    `${BUTTON}: ${link}`,
    "",
    ...NOTES.flatMap((line) => [line, ""]),
    FOOTER,
    "",
  ].join("\n");
  return { subject: OWNER_INVITE_SUBJECT, html, text };
}
