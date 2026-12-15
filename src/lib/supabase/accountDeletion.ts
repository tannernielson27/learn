import type { SupabaseClient } from "@supabase/supabase-js";
import {
  isRequestOutcome,
  parseDeletionPreview,
  type DeletionPreview,
  type RequestOutcome,
} from "@/lib/account/deletion";
import type { Database } from "./database.types";

/**
 * Delete your account's database calls (#708, migration 20261208000400_account_deletion).
 * `createAccountDeletionStore` takes the signed-in person's own client: every function there acts
 * for `auth.uid()` and nobody else. `createAccountDeletionMailStore` takes the service role, for
 * the cron route. Errors name the function and the Postgres code and nothing else.
 */

type Client = SupabaseClient<Database>;

function failure(fn: string, error: { code?: string }): Error {
  return new Error(`${fn}: ${error.code ?? "unknown"}`);
}

export interface AccountDeletionStore {
  preview(): Promise<DeletionPreview>;
  request(input: {
    successor: string | null;
    closeWorkspace: boolean;
  }): Promise<{ outcome: RequestOutcome; deleteAfter: Date | null }>;
  cancel(): Promise<"cancelled" | "not_pending">;
}

export function createAccountDeletionStore(client: Client): AccountDeletionStore {
  return {
    async preview() {
      const { data, error } = await client.rpc("account_deletion_preview");
      if (error) throw failure("account_deletion_preview", error);
      const parsed = parseDeletionPreview(Array.isArray(data) ? data[0] : data);
      if (!parsed) throw new Error("account_deletion_preview: no row");
      return parsed;
    },

    async request({ successor, closeWorkspace }) {
      const { data, error } = await client.rpc("request_account_deletion", {
        ...(successor ? { p_successor: successor } : {}),
        p_close_workspace: closeWorkspace,
      });
      if (error) throw failure("request_account_deletion", error);
      const row = Array.isArray(data) ? data[0] : data;
      if (!row || !isRequestOutcome(row.outcome)) {
        throw new Error("request_account_deletion: unexpected answer");
      }
      const after = row.delete_after ? new Date(row.delete_after) : null;
      return {
        outcome: row.outcome,
        deleteAfter: after && !Number.isNaN(after.getTime()) ? after : null,
      };
    },

    async cancel() {
      const { data, error } = await client.rpc("cancel_account_deletion");
      if (error) throw failure("cancel_account_deletion", error);
      if (data !== "cancelled" && data !== "not_pending") {
        throw new Error("cancel_account_deletion: unexpected answer");
      }
      return data;
    },
  };
}

/** One queued notice: the 2-day reminder, or "it is done". */
export interface QueuedDeletionMail {
  id: string;
  kind: "reminder" | "deleted";
  profileId: string;
  email: string;
  deleteAfter: Date;
}

export interface AccountDeletionMailStore {
  due(): Promise<QueuedDeletionMail[]>;
  /** Drops a sent row; for a done notice, the send's email log row keeps a hashed address. */
  record(id: string, logId: string | null): Promise<boolean>;
}

export function createAccountDeletionMailStore(service: Client): AccountDeletionMailStore {
  return {
    async due() {
      const { data, error } = await service.rpc("due_account_deletion_mail");
      if (error) throw failure("due_account_deletion_mail", error);
      return (data ?? []).flatMap((row) => {
        const after = new Date(row.delete_after);
        if (
          (row.kind !== "reminder" && row.kind !== "deleted") ||
          typeof row.email !== "string" ||
          Number.isNaN(after.getTime())
        ) {
          return [];
        }
        return [
          {
            id: row.id,
            kind: row.kind,
            profileId: row.profile_id,
            email: row.email,
            deleteAfter: after,
          },
        ];
      });
    },

    async record(id, logId) {
      const { data, error } = await service.rpc("record_account_deletion_mail", {
        p_id: id,
        ...(logId ? { p_log_id: logId } : {}),
      });
      if (error) throw failure("record_account_deletion_mail", error);
      return data === true;
    },
  };
}
