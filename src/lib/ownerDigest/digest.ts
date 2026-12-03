/**
 * The daily owner digest's content (#688, ADR 0021 §6): what `owner_digest_rows` answers, sorted
 * into what the email says, or null when there is nothing to say. Pure: no React, no Next, no
 * Supabase.
 */

/** One row of `owner_digest_rows`. */
export interface DigestRow {
  section: string;
  profileId: string | null;
  /** A name or an address (sign-up), an address or null (bounce), a workspace (access ending). */
  label: string | null;
  /** The role (sign-up), 'bounced' or 'complained' (bounce), the grant kind (access ending). */
  detail: string | null;
  at: string | null;
  /** Only on the one 'sends' row. */
  total: number | null;
}

/** One platform owner. */
export interface DigestRecipient {
  profileId: string;
  email: string;
}

export interface DigestContent {
  /** Each new account's name, or its address when it has none. */
  signUps: string[];
  bounces: { label: string | null; kind: "bounced" | "complained" }[];
  accessEnding: { workspace: string; kind: string; endsAt: string | null }[];
  /** Emails the log has for the day, suppressed ones aside. */
  sends: number;
}

/** Resend's free plan (ADR 0021, Consequences): the digest shows the day's sends against it. */
export const RESEND_DAILY_LIMIT = 100;

/** How far back one digest looks. */
export const DIGEST_WINDOW_MS = 24 * 60 * 60_000;

/**
 * Sorts the rows into the email's sections. Null when there is no sign-up, no bounce and no free
 * access ending: on such a day no digest is sent (owner decision 2026-12-02). The send count alone
 * is not news.
 */
export function buildDigest(rows: readonly DigestRow[]): DigestContent | null {
  const content: DigestContent = { signUps: [], bounces: [], accessEnding: [], sends: 0 };
  for (const row of rows) {
    switch (row.section) {
      case "sign_up":
        content.signUps.push(row.label?.trim() || "An account with no address");
        break;
      case "bounce":
        content.bounces.push({
          label: row.label?.trim() || null,
          kind: row.detail === "complained" ? "complained" : "bounced",
        });
        break;
      case "access_ending":
        content.accessEnding.push({
          workspace: row.label?.trim() || "A workspace",
          kind: row.detail ?? "",
          endsAt: row.at,
        });
        break;
      case "sends":
        content.sends = Math.max(0, Math.trunc(row.total ?? 0));
        break;
      default:
        break;
    }
  }
  const news = content.signUps.length + content.bounces.length + content.accessEnding.length;
  return news > 0 ? content : null;
}

/** The UTC day of `now`, as YYYY-MM-DD: one digest per owner per day. */
export function digestDay(now: Date): string {
  return now.toISOString().slice(0, 10);
}
