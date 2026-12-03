/**
 * The emails sent before access ends (#665, ADR 0020), one per reminder the database says is due
 * (`public.due_access_reminders`, migration 20261205000100):
 *
 *   founder_7d, founder_1d   a semester pass or a Program trial ends: to the person who started
 *                            the workspace, with the way to subscribe on the billing page.
 *   founder_30d              a Program contract's last day is near: to the same person, who
 *                            replies to renew.
 *   owner_60d, owner_30d     the same contract, to the owner's sales and support inbox: "send the
 *                            renewal invoice".
 *
 * Plain and short, no emoji, the end in Mountain time. A founder's email has its replies go to
 * support@learnursing.app, never to the noreply sender. Nothing here says what happens to the
 * workspace afterwards: billing enforcement is off (ADR 0020), and an email does not threaten.
 *
 * The workspace's name is the one value a person typed: it is put on one line and clipped, and the
 * layout escapes it. Pure: no Next, no Supabase, no environment; `now` is a parameter.
 */
import { formatBillingLastDay } from "@/lib/billing/billingCopy";
import { daysLeftPhrase, mountainDaysUntil } from "@/lib/billing/banner";
import { renderEmailDocument, type EmailLayout } from "../layout";

/** The owner's sales and support inbox (owner decisions 2026-12-02). */
export const SUPPORT_ADDRESS = "support@learnursing.app";

export const ACCESS_REMINDER_KINDS = [
  "founder_7d",
  "founder_1d",
  "founder_30d",
  "owner_60d",
  "owner_30d",
] as const;

export type AccessReminderKind = (typeof ACCESS_REMINDER_KINDS)[number];

export interface AccessReminderContent {
  grantId: string;
  /** As the database sends it; anything not one of the five draws nothing. */
  reminder: string;
  /** `access_grants.kind`: semester, program_trial or program. */
  grantKind: string;
  /** `access_grants.expires_at`, ISO. */
  endsAt: string;
  /** The address of the person who started the workspace, or null when there is none. */
  founderEmail: string | null;
  workspaceName: string;
  /** The contract's reference, on an owner reminder only. */
  contractRef: string | null;
  /** The workspace page's Billing section, on the site's canonical origin. */
  billingLink: string;
  now: Date;
}

export interface RenderedAccessReminder {
  to: string;
  /** Where a reply goes: support, on every email to a founder. */
  replyTo?: string;
  subject: string;
  text: string;
  html: string;
}

const NAME_LIMIT = 120;
const ZONE = "America/Denver";

const FOUNDER_FOOTER = "Sent by LeaRN, an NCLEX practice app, because you started this workspace.";

/** One line, trimmed, and no longer than `limit`: white space and control characters collapse. */
function oneLine(value: string, limit: number): string {
  const flat = value.replace(/[\s\p{Cc}]+/gu, " ").trim();
  return flat.length > limit ? `${flat.slice(0, limit)}...` : flat;
}

const DATE = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: ZONE,
});

const CLOCK = new Intl.DateTimeFormat("en-US", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZoneName: "short",
  timeZone: ZONE,
});

/** "9 November 2026 at 23:00 MST": the moment a pass or a trial ends, in Mountain time. */
function endsAtWords(end: Date): string {
  const parts = Object.fromEntries(CLOCK.formatToParts(end).map((p) => [p.type, p.value]));
  return `${DATE.format(end)} at ${parts.hour}:${parts.minute} ${parts.timeZoneName}`;
}

interface Copy {
  to: string;
  replyTo?: string;
  subject: string;
  heading: string;
  lines: string[];
  action?: { label: string; href: string };
  footer: string;
}

function passOrTrialCopy(content: AccessReminderContent, to: string, end: Date): Copy {
  const workspace = oneLine(content.workspaceName, NAME_LIMIT);
  const what = content.grantKind === "semester" ? "semester pass" : "Program trial";
  const when = daysLeftPhrase(mountainDaysUntil(end, content.now));
  const todo =
    content.grantKind === "semester"
      ? "To keep teaching with LeaRN after that, subscribe on the billing page."
      : "To keep teaching with LeaRN after that, subscribe on the billing page, or reply to this email to talk about Program for your school.";
  return {
    to,
    replyTo: SUPPORT_ADDRESS,
    subject: `Your ${what} ends ${when}`,
    heading: `Your ${what} for "${workspace}" ends ${when}.`,
    lines: [`It ends on ${endsAtWords(end)} (Mountain time).`, todo],
    action: { label: "Open billing", href: content.billingLink },
    footer: FOUNDER_FOOTER,
  };
}

/** Days from today to the contract's last day, both in Mountain time. */
function contractDaysLeft(content: AccessReminderContent, end: Date): number {
  return mountainDaysUntil(new Date(end.getTime() - 1), content.now);
}

function contractFounderCopy(content: AccessReminderContent, to: string, end: Date): Copy {
  const workspace = oneLine(content.workspaceName, NAME_LIMIT);
  const lastDay = formatBillingLastDay(content.endsAt) as string;
  return {
    to,
    replyTo: SUPPORT_ADDRESS,
    subject: `Your Program contract runs through ${lastDay}`,
    heading: `Your Program contract for "${workspace}" runs through ${lastDay}.`,
    lines: [
      `Its last day is ${contractDaysLeft(content, end)} days from today (Mountain time).`,
      "To renew it, reply to this email and we will send the renewal invoice.",
    ],
    footer: FOUNDER_FOOTER,
  };
}

function contractOwnerCopy(content: AccessReminderContent, end: Date): Copy {
  const workspace = oneLine(content.workspaceName, NAME_LIMIT);
  const lastDay = formatBillingLastDay(content.endsAt) as string;
  const founder = content.founderEmail ? oneLine(content.founderEmail, 254) : null;
  const ref = content.contractRef ? oneLine(content.contractRef, 200) : null;
  const before = content.reminder === "owner_60d" ? 60 : 30;
  const subject = `Program for ${workspace} ends ${lastDay}: send the renewal invoice`;
  return {
    to: SUPPORT_ADDRESS,
    subject,
    heading: subject,
    lines: [
      `Workspace: ${workspace}`,
      `Started by: ${founder ?? "no one (the workspace has no founder)"}`,
      `Contract reference: ${ref ?? "none"}`,
      `Last day: ${lastDay}, ${contractDaysLeft(content, end)} days from today (Mountain time).`,
      `Once it is paid: pnpm program extend ${founder ?? "<address>"} --ends YYYY-MM-DD`,
    ],
    footer: `Sent by LeaRN's access reminders, ${before} days before a Program contract ends.`,
  };
}

function isReminder(value: string): value is AccessReminderKind {
  return (ACCESS_REMINDER_KINDS as readonly string[]).includes(value);
}

function copyFor(content: AccessReminderContent): Copy | null {
  const end = new Date(content.endsAt);
  if (Number.isNaN(end.getTime()) || !isReminder(content.reminder)) return null;
  const founder = content.founderEmail;
  const passOrTrial = content.grantKind === "semester" || content.grantKind === "program_trial";
  switch (content.reminder) {
    case "founder_7d":
    case "founder_1d":
      return passOrTrial && founder ? passOrTrialCopy(content, founder, end) : null;
    case "founder_30d":
      return content.grantKind === "program" && founder
        ? contractFounderCopy(content, founder, end)
        : null;
    case "owner_60d":
    case "owner_30d":
      return content.grantKind === "program" ? contractOwnerCopy(content, end) : null;
  }
}

function layoutFor(copy: Copy): EmailLayout {
  return {
    title: copy.subject,
    heading: copy.heading,
    paragraphs: copy.lines,
    ...(copy.action ? { action: copy.action } : {}),
    footer: copy.footer,
  };
}

function renderText(copy: Copy): string {
  return [
    copy.heading,
    "",
    ...copy.lines.flatMap((line) => [line, ""]),
    ...(copy.action ? [`${copy.action.label}: ${copy.action.href}`, ""] : []),
    copy.footer,
    "",
  ].join("\n");
}

/** The email for one due reminder, or null for one this code does not know how to word. */
export function renderAccessReminder(
  content: AccessReminderContent,
): RenderedAccessReminder | null {
  const copy = copyFor(content);
  if (!copy) return null;
  return {
    to: copy.to,
    ...(copy.replyTo ? { replyTo: copy.replyTo } : {}),
    subject: copy.subject,
    text: renderText(copy),
    html: renderEmailDocument(layoutFor(copy)),
  };
}

/** The same grant, reminder and end sends once, however often a run is retried. */
export function accessReminderIdempotencyKey(
  content: Pick<AccessReminderContent, "grantId" | "reminder" | "endsAt">,
): string {
  const seconds = Math.floor(new Date(content.endsAt).getTime() / 1000);
  return `access-reminder:${content.grantId}:${content.reminder}:${seconds}`;
}
