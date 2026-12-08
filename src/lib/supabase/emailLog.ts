import type { SupabaseClient } from "@supabase/supabase-js";
import type { EmailCategory } from "@/lib/email/kinds";
import type { EmailKind, EmailLogStore } from "@/lib/email/send";
import type { Database } from "./database.types";

/**
 * The email log and the do-not-send list (#684, migration 20261207000100_email_log), against the
 * database. Service role only: every function here is granted to `service_role` and nobody else.
 *
 * `start` and `finish` are what `sendLoggedEmail` calls. `start` with a category (an optional kind,
 * #707) goes through `log_optional_email_send` (20261208000300_email_preferences), which also
 * answers `opted_out` when the account switched that category off. The rest are for the Resend webhook
 * (#685) and the owner page: `setStatus` moves a sent row on by Resend's id and never backwards,
 * `suppress` puts an address on the list, `isSuppressed` asks.
 *
 * Errors name the function and the Postgres code and nothing else, so callers can log them.
 */

type Client = SupabaseClient<Database>;

/** What the webhook may set. A row only moves forward; see `set_email_status`. */
export type WebhookEmailStatus =
  "sent" | "delivered" | "delayed" | "bounced" | "complained" | "failed";

export type SetEmailStatusOutcome = "updated" | "unchanged" | "not_found";

export type SuppressionReason = "bounced" | "complained" | "owner";

export interface EmailLogAdmin extends EmailLogStore {
  setStatus(
    resendId: string,
    status: WebhookEmailStatus,
    errorKind?: string,
  ): Promise<SetEmailStatusOutcome>;
  /** True when the address was added, false when it was already on the list. */
  suppress(email: string, reason: SuppressionReason): Promise<boolean>;
  isSuppressed(email: string): Promise<boolean>;
}

const SET_OUTCOMES: ReadonlySet<string> = new Set<SetEmailStatusOutcome>([
  "updated",
  "unchanged",
  "not_found",
]);

function failure(fn: string, error: { code?: string }): Error {
  return new Error(`${fn}: ${error.code ?? "unknown"}`);
}

export function createEmailLogStore(service: Client): EmailLogAdmin {
  return {
    async start(entry: {
      kind: EmailKind;
      to: string;
      profileId: string | null;
      causedBy: string | null;
      category?: EmailCategory;
    }) {
      const who = {
        p_kind: entry.kind,
        p_recipient_email: entry.to,
        ...(entry.profileId ? { p_profile_id: entry.profileId } : {}),
        ...(entry.causedBy ? { p_caused_by: entry.causedBy } : {}),
      };
      const fn = entry.category ? "log_optional_email_send" : "log_email_send";
      const { data, error } = entry.category
        ? await service.rpc("log_optional_email_send", { ...who, p_category: entry.category })
        : await service.rpc("log_email_send", who);
      if (error) throw failure(fn, error);
      const row = data?.[0];
      const status = row?.status;
      if (
        !row ||
        (status !== "queued" &&
          status !== "suppressed" &&
          !(entry.category && status === "opted_out"))
      ) {
        throw failure(fn, { code: "no_row" });
      }
      return { id: row.id, status: status as "queued" | "suppressed" | "opted_out" };
    },

    async finish(id, outcome) {
      const { error } = await service.rpc("record_email_send", {
        p_id: id,
        ...("resendId" in outcome
          ? { p_resend_id: outcome.resendId }
          : { p_error_kind: outcome.errorKind }),
      });
      if (error) throw failure("record_email_send", error);
    },

    async setStatus(resendId, status, errorKind) {
      const { data, error } = await service.rpc("set_email_status", {
        p_resend_id: resendId,
        p_status: status,
        ...(errorKind ? { p_error_kind: errorKind } : {}),
      });
      if (error) throw failure("set_email_status", error);
      return typeof data === "string" && SET_OUTCOMES.has(data)
        ? (data as SetEmailStatusOutcome)
        : "not_found";
    },

    async suppress(email, reason) {
      const { data, error } = await service.rpc("add_email_suppression", {
        p_email: email,
        p_reason: reason,
      });
      if (error) throw failure("add_email_suppression", error);
      return data === true;
    },

    async isSuppressed(email) {
      const { data, error } = await service.rpc("is_email_suppressed", { p_email: email });
      if (error) throw failure("is_email_suppressed", error);
      return data === true;
    },
  };
}
