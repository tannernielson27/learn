import type { EmailCategory } from "./kinds";
import type { EmailKind, EmailLogStore } from "./send";

export interface MemoryEmailLogRow {
  id: string;
  kind: EmailKind;
  recipientEmail: string;
  profileId: string | null;
  causedBy: string | null;
  status: "queued" | "suppressed" | "sent" | "failed";
  resendId: string | null;
  errorKind: string | null;
}

export interface MemoryEmailLog extends EmailLogStore {
  /** Every row so far, oldest first, as copies. */
  rows(): MemoryEmailLogRow[];
  /**
   * For each `start`, oldest first, the category it was checked against (#707), or null: a
   * required kind is never checked.
   */
  categoriesChecked(): (EmailCategory | null)[];
}

/**
 * For tests: the email log in memory, behaving like `log_email_send` and `record_email_send`. An
 * address in `suppressed` (any case) is logged as suppressed; only a queued row is finished. An
 * account in `optedOut` for a category, sent an email of that category, is logged as suppressed
 * with error kind `opted_out`, as `log_optional_email_send` does (#707).
 */
export function createMemoryEmailLog(
  options: {
    suppressed?: readonly string[];
    optedOut?: readonly { profileId: string; category: EmailCategory }[];
  } = {},
): MemoryEmailLog {
  const suppressed = new Set((options.suppressed ?? []).map((e) => e.trim().toLowerCase()));
  const optedOut = options.optedOut ?? [];
  const rows: MemoryEmailLogRow[] = [];
  const checked: (EmailCategory | null)[] = [];
  return {
    async start(entry) {
      const category = entry.category ?? null;
      checked.push(category);
      const off =
        category !== null &&
        optedOut.some((o) => o.profileId === entry.profileId && o.category === category);
      if (off) {
        const row: MemoryEmailLogRow = {
          id: `log-${rows.length + 1}`,
          kind: entry.kind,
          recipientEmail: entry.to,
          profileId: entry.profileId,
          causedBy: entry.causedBy,
          status: "suppressed",
          resendId: null,
          errorKind: "opted_out",
        };
        rows.push(row);
        return { id: row.id, status: "opted_out" as const };
      }
      const status = suppressed.has(entry.to.trim().toLowerCase()) ? "suppressed" : "queued";
      const row: MemoryEmailLogRow = {
        id: `log-${rows.length + 1}`,
        kind: entry.kind,
        recipientEmail: entry.to,
        profileId: entry.profileId,
        causedBy: entry.causedBy,
        status,
        resendId: null,
        errorKind: null,
      };
      rows.push(row);
      return { id: row.id, status };
    },
    async finish(id, outcome) {
      const row = rows.find((r) => r.id === id);
      if (!row || row.status !== "queued") return;
      if ("resendId" in outcome) {
        row.status = "sent";
        row.resendId = outcome.resendId;
      } else {
        row.status = "failed";
        row.errorKind = outcome.errorKind;
      }
    },
    rows() {
      return rows.map((r) => ({ ...r }));
    },
    categoriesChecked() {
      return [...checked];
    },
  };
}
