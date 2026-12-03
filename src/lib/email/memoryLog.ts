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
}

/**
 * For tests: the email log in memory, behaving like `log_email_send` and `record_email_send`. An
 * address in `suppressed` (any case) is logged as suppressed; only a queued row is finished.
 */
export function createMemoryEmailLog(
  options: { suppressed?: readonly string[] } = {},
): MemoryEmailLog {
  const suppressed = new Set((options.suppressed ?? []).map((e) => e.trim().toLowerCase()));
  const rows: MemoryEmailLogRow[] = [];
  return {
    async start(entry) {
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
  };
}
