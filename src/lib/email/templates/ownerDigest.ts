/**
 * The daily owner digest (#688, ADR 0021 §6): new sign-ups, bounces and complaints, free access
 * ending within 14 days, and the day's sends against the Resend plan. Sent to each platform owner
 * as kind `digest`, never on a day with nothing to report. Its one link is the People page: never
 * a sign-in link.
 *
 * Names, addresses and workspace names are other people's words: every string goes through the
 * layout, which escapes it.
 *
 * Pure: no Next, no Supabase, no environment.
 */
import { RESEND_DAILY_LIMIT, type DigestContent } from "@/lib/ownerDigest/digest";
import { renderEmailDocument, type EmailLayout } from "../layout";

export interface RenderedOwnerDigest {
  subject: string;
  text: string;
  html: string;
}

/** How many names one section lists before "and N more". */
export const DIGEST_LIST_LIMIT = 10;

const HEADING = "What happened on LeaRN";
const BUTTON = "Open People";
const FOOTER =
  "Sent by LeaRN to its platform owners, once a day when there is something to report.";

const GRANT_WORDS: Record<string, string> = {
  exempt: "free access",
  grandfathered: "free access (grandfathered)",
  beta: "beta access",
  semester: "semester pass",
  program_trial: "Program trial",
  program: "Program",
};

const DATE = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });

function day(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : DATE.format(date);
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

function listed(items: readonly string[]): string {
  const shown = items.slice(0, DIGEST_LIST_LIMIT);
  const rest = items.length - shown.length;
  return rest > 0 ? `${shown.join(", ")} and ${rest} more` : shown.join(", ");
}

/** The subject: what there is, in counts. */
export function digestSubject(content: DigestContent): string {
  const parts = [
    content.signUps.length ? plural(content.signUps.length, "sign-up", "sign-ups") : "",
    content.bounces.length ? plural(content.bounces.length, "bounce", "bounces") : "",
    content.accessEnding.length
      ? plural(content.accessEnding.length, "free access ending", "free accesses ending")
      : "",
  ].filter(Boolean);
  return `LeaRN today: ${parts.join(", ")}`;
}

/** One sentence per section that has something in it. */
export function digestParagraphs(content: DigestContent): string[] {
  const paragraphs: string[] = [];
  if (content.signUps.length) {
    paragraphs.push(
      `${plural(content.signUps.length, "new sign-up", "new sign-ups")}: ${listed(content.signUps)}.`,
    );
  }
  if (content.bounces.length) {
    const words = content.bounces.map(
      (bounce) =>
        `${bounce.label ?? "an address no longer kept"} (${
          bounce.kind === "complained" ? "marked as spam" : "bounced"
        })`,
    );
    paragraphs.push(
      `${plural(content.bounces.length, "email", "emails")} bounced or marked as spam: ${listed(words)}. Each address is on the do-not-send list now.`,
    );
  }
  if (content.accessEnding.length) {
    const words = content.accessEnding.map((grant) => {
      const kind = GRANT_WORDS[grant.kind] ?? "free access";
      const when = day(grant.endsAt);
      return `${grant.workspace} (${kind}${when ? `, ends ${when}` : ""})`;
    });
    paragraphs.push(`Free access ending in the next 14 days: ${listed(words)}.`);
  }
  return paragraphs;
}

/** The send count, against the plan's daily limit. */
export function digestSendsNote(content: DigestContent): string {
  return `${plural(content.sends, "email", "emails")} sent in the last day, of ${RESEND_DAILY_LIMIT} a day on the Resend plan.`;
}

/** The HTML part's layout, for a preview that renders it inside a page. */
export function ownerDigestEmail(content: DigestContent, peopleLink: string): EmailLayout {
  return {
    title: digestSubject(content),
    heading: HEADING,
    paragraphs: digestParagraphs(content),
    action: { label: BUTTON, href: peopleLink },
    notes: [digestSendsNote(content)],
    footer: FOOTER,
  };
}

/** Both parts. Throws if `peopleLink` is not an http(s) address, so a bad link is never mailed. */
export function renderOwnerDigestEmail(
  content: DigestContent,
  peopleLink: string,
): RenderedOwnerDigest {
  const html = renderEmailDocument(ownerDigestEmail(content, peopleLink));
  const text = [
    HEADING,
    "",
    ...digestParagraphs(content).flatMap((line) => [line, ""]),
    `${BUTTON}: ${peopleLink}`,
    "",
    digestSendsNote(content),
    "",
    FOOTER,
    "",
  ].join("\n");
  return { subject: digestSubject(content), html, text };
}
