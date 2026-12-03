/**
 * The email a workspace's founder gets when a platform owner gives, extends or ends its free
 * access or Program from the People page (#689, ADR 0021 §7). Sent by the app (`sendFreeAccessEmail`
 * in src/lib/owner) as kind `access_granted` or `access_revoked`.
 *
 * The words are Billing's (src/lib/billing/billingCopy.ts, docs/glossary.md): beta, grandfathered
 * and exempt are all "free access" and never named; a Program and a Program trial are named with
 * their end and their teachers; no price anywhere. Dates arrive already written ("31 August
 * 2031"), so this module stays pure.
 *
 * Pure: no Next, no Supabase, no environment.
 */
import { renderEmailDocument, type EmailLayout } from "../layout";

/** What happened: given, a Program's end moved, or ended. */
export type FreeAccessEvent = "granted" | "extended" | "revoked";

/** What the workspace has, in the teacher's words: free access, a Program trial or a Program. */
export type FreeAccessKindWords = "free_access" | "program_trial" | "program";

export interface FreeAccessEmailContent {
  event: FreeAccessEvent;
  access: FreeAccessKindWords;
  /** The last day it counts, written out, or null for open-ended. */
  lastDay: string | null;
  /** The most teachers it allows, when there is a number to give. */
  teacherCap: number | null;
  /** The workspace page, on the canonical origin. */
  link: string;
}

export interface RenderedFreeAccessEmail {
  subject: string;
  text: string;
  html: string;
}

const BUTTON = "Open your workspace";

const FOOTER = "Sent by LeaRN, an NCLEX practice app, because you started a LeaRN workspace.";

function teachers(cap: number | null): string {
  return cap ? `, for up to ${cap} teachers` : "";
}

function words(content: FreeAccessEmailContent): { subject: string; paragraphs: string[] } {
  const { event, access, lastDay, teacherCap } = content;
  if (event === "revoked") {
    const ended = [
      "Everything in your workspace stays where it is. Billing, on your workspace page, shows what it has now.",
    ];
    if (access === "free_access") {
      return {
        subject: "Your LeaRN workspace's free access has ended",
        paragraphs: ["The LeaRN team has ended your workspace's free access.", ...ended],
      };
    }
    const name = access === "program" ? "Program" : "Program trial";
    return {
      subject: `Your LeaRN ${name} has ended`,
      paragraphs: [`The LeaRN team has ended your workspace's ${name}.`, ...ended],
    };
  }

  if (event === "extended") {
    return {
      subject: "Your LeaRN Program has been extended",
      paragraphs: [
        `Your workspace's Program now runs${lastDay ? ` through ${lastDay}` : ""}${teachers(teacherCap)}.`,
        "Nothing else changes.",
      ],
    };
  }

  if (access === "program_trial") {
    return {
      subject: "Your LeaRN Program trial has started",
      paragraphs: [
        "The LeaRN team started a Program trial for your workspace.",
        `It ends${lastDay ? ` on ${lastDay}` : ""}, with up to ${teacherCap ?? 15} teachers.`,
      ],
    };
  }
  if (access === "program") {
    return {
      subject: "Your LeaRN Program has started",
      paragraphs: [
        `Your workspace has a Program${lastDay ? ` through ${lastDay}` : ""}${teachers(teacherCap)}.`,
        "Every teacher in your workspace can use LeaRN. There is nothing to pay here.",
      ],
    };
  }
  return {
    subject: "Your LeaRN workspace has free access",
    paragraphs: [
      "The LeaRN team has given your workspace free access. There is nothing to pay.",
      ...(lastDay ? [`Your free access lasts through ${lastDay}.`] : []),
    ],
  };
}

/** The HTML part's layout, for a preview that renders it inside a page. */
export function freeAccessEmail(content: FreeAccessEmailContent): EmailLayout {
  const { subject, paragraphs } = words(content);
  return {
    title: subject,
    heading: subject,
    paragraphs,
    action: { label: BUTTON, href: content.link },
    footer: FOOTER,
  };
}

/** Both parts. Throws if the link is not an http(s) address, so a bad link is never mailed. */
export function renderFreeAccessEmail(content: FreeAccessEmailContent): RenderedFreeAccessEmail {
  const { subject, paragraphs } = words(content);
  const html = renderEmailDocument(freeAccessEmail(content));
  const text = [
    subject,
    "",
    ...paragraphs.flatMap((line) => [line, ""]),
    `${BUTTON}: ${content.link}`,
    "",
    FOOTER,
    "",
  ].join("\n");
  return { subject, html, text };
}
