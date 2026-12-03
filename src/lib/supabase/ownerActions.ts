import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "./database.types";

/**
 * The owner's per-person database calls (#688, migration 20261206000300_audit_events). Service
 * role only: each function is granted to `service_role` and nobody else, and each checks the owner
 * id it is given against `private.platform_owners` again.
 *
 * Errors name the function and the Postgres code and nothing else, so callers can log them.
 */

type Client = SupabaseClient<Database>;

export const SET_ROLE_OUTCOMES = [
  "changed",
  "unchanged",
  "not_owner",
  "invalid",
  "not_found",
  "student",
  "last_admin",
] as const;
export type SetRoleOutcome = (typeof SET_ROLE_OUTCOMES)[number];

export const REMOVE_OUTCOMES = [
  "removed",
  "not_owner",
  "not_found",
  "student",
  "not_shared",
  "is_admin",
] as const;
export type RemoveFromSharedOutcome = (typeof REMOVE_OUTCOMES)[number];

export const CLEAR_OUTCOMES = ["cleared", "not_suppressed", "not_owner", "invalid"] as const;
export type ClearSuppressionOutcome = (typeof CLEAR_OUTCOMES)[number];

/** One line of a person's history, as `owner_person_history` answers it. */
export interface HistoryRow {
  source: "email" | "audit";
  at: string;
  action: string;
  status: string | null;
  actorKind: string;
  detail: Record<string, unknown>;
}

/** An action the database does not see, recorded by the app. */
export interface AuditInput {
  owner: string;
  action: "owner_send_sign_in_link" | "owner_send_password_reset" | "owner_resend_invite";
  subject: string;
  detail?: Record<string, string | boolean>;
}

export interface OwnerActionStore {
  history(owner: string, profileId: string): Promise<HistoryRow[]>;
  setRole(owner: string, profileId: string, role: "instructor" | "admin"): Promise<SetRoleOutcome>;
  removeFromShared(owner: string, profileId: string): Promise<RemoveFromSharedOutcome>;
  clearSuppression(owner: string, email: string): Promise<ClearSuppressionOutcome>;
  /** Writes one owner row in the audit log. Rejects when it cannot. */
  recordAudit(input: AuditInput): Promise<void>;
}

function failure(fn: string, error: { code?: string }): Error {
  return new Error(`${fn}: ${error.code ?? "unknown"}`);
}

function pick<T extends string>(values: readonly T[], value: unknown, otherwise: T): T {
  return values.find((candidate) => candidate === value) ?? otherwise;
}

function detailOf(value: Json | null | undefined): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? { ...value } : {};
}

export function createOwnerActionStore(service: Client): OwnerActionStore {
  return {
    async history(owner, profileId) {
      const { data, error } = await service.rpc("owner_person_history", {
        p_owner: owner,
        p_profile: profileId,
      });
      if (error) throw failure("owner_person_history", error);
      return (data ?? []).map((row) => ({
        source: row.source === "email" ? "email" : "audit",
        at: row.at,
        action: row.action,
        status: row.status ?? null,
        actorKind: row.actor_kind ?? "system",
        detail: detailOf(row.detail),
      }));
    },

    async setRole(owner, profileId, role) {
      const { data, error } = await service.rpc("owner_set_role", {
        p_owner: owner,
        p_profile: profileId,
        p_role: role,
      });
      if (error) throw failure("owner_set_role", error);
      return pick(SET_ROLE_OUTCOMES, data, "invalid");
    },

    async removeFromShared(owner, profileId) {
      const { data, error } = await service.rpc("owner_remove_from_shared_workspace", {
        p_owner: owner,
        p_profile: profileId,
      });
      if (error) throw failure("owner_remove_from_shared_workspace", error);
      return pick(REMOVE_OUTCOMES, data?.[0]?.outcome, "not_found");
    },

    async clearSuppression(owner, email) {
      const { data, error } = await service.rpc("owner_clear_suppression", {
        p_owner: owner,
        p_email: email,
      });
      if (error) throw failure("owner_clear_suppression", error);
      return pick(CLEAR_OUTCOMES, data, "invalid");
    },

    async recordAudit({ owner, action, subject, detail = {} }) {
      const { error } = await service.rpc("record_audit_event", {
        p_actor: owner,
        p_actor_kind: "owner",
        p_action: action,
        p_subject_profile: subject,
        p_detail: detail,
      });
      if (error) throw failure("record_audit_event", error);
    },
  };
}
