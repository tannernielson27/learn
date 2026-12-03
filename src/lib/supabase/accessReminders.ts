import type { SupabaseClient } from "@supabase/supabase-js";
import type { AccessReminderStore, DueAccessReminder } from "@/lib/accessReminders/cronRoute";
import type { Database } from "./database.types";

type Client = SupabaseClient<Database>;

/**
 * The access reminders' two database functions (#665, migration 20261205000100), with the service
 * role: both are granted to `service_role` and to nobody else. `due_access_reminders` reads the
 * founder's address from auth.users, so the route must not log what it returns.
 *
 * An error names the function and the Postgres code and nothing else, so the route can log it.
 */
export function createAccessReminderStore(service: Client): AccessReminderStore {
  return {
    async due() {
      const { data, error } = await service.rpc("due_access_reminders");
      if (error) throw new Error(`due_access_reminders: ${error.code ?? "unknown"}`);
      return (data ?? []).map((row): DueAccessReminder => ({
        grantId: row.grant_id,
        reminder: row.reminder,
        grantKind: row.grant_kind,
        endsAt: row.ends_at,
        founderEmail: row.founder_email ?? null,
        workspaceName: row.workspace_name,
        contractRef: row.contract_ref ?? null,
      }));
    },
    async record(entry) {
      const { data, error } = await service.rpc("record_access_reminder", {
        p_grant_id: entry.grantId,
        p_reminder: entry.reminder,
        p_ends_at: entry.endsAt,
        p_message_id: entry.messageId,
      });
      if (error) throw new Error(`record_access_reminder: ${error.code ?? "unknown"}`);
      return data === true;
    },
  };
}
