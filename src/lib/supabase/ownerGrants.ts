import type { SupabaseClient } from "@supabase/supabase-js";
import type { FreeGrant } from "@/lib/owner/freeAccessState";
import type { Database } from "./database.types";

/**
 * Free access from the People page (#689, migration 20261207000400_owner_grants). Service role
 * only: each function is granted to `service_role` and nobody else, checks the owner id it is
 * given against `private.platform_owners` again, and writes its own audit row. The Program calls
 * go through #664's grant_program_trial, grant_program, extend_program and revoke_program.
 *
 * Errors name the function and the Postgres code and nothing else, so callers can log them.
 */

type Client = SupabaseClient<Database>;

export const GIVE_ACCESS_OUTCOMES = [
  "granted",
  "not_owner",
  "bad_kind",
  "bad_reason",
  "bad_dates",
  "not_found",
  "has_access",
  "paid_plan",
  "invalid",
] as const;
export type GiveAccessOutcome = (typeof GIVE_ACCESS_OUTCOMES)[number];

export const GIVE_PROGRAM_OUTCOMES = [
  "granted",
  "not_owner",
  "bad_kind",
  "invalid",
  "bad_ref",
  "paid_plan",
  "unknown_founder",
  "bad_band",
  "bad_dates",
  "has_program",
  "trial_used",
] as const;
export type GiveProgramOutcome = (typeof GIVE_PROGRAM_OUTCOMES)[number];

export const EXTEND_OUTCOMES = [
  "extended",
  "not_owner",
  "unknown_founder",
  "no_program",
  "bad_dates",
] as const;
export type ExtendProgramOutcome = (typeof EXTEND_OUTCOMES)[number];

export const REVOKE_PROGRAM_OUTCOMES = [
  "revoked",
  "not_owner",
  "unknown_founder",
  "bad_reason",
] as const;
export type RevokeProgramOutcome = (typeof REVOKE_PROGRAM_OUTCOMES)[number];

export const REVOKE_ACCESS_OUTCOMES = [
  "revoked",
  "not_owner",
  "not_found",
  "already_ended",
  "program",
  "not_free",
  "shared",
  "bad_reason",
] as const;
export type RevokeAccessOutcome = (typeof REVOKE_ACCESS_OUTCOMES)[number];

/** The kinds the page gives: beta and grandfathered here, never exempt. */
export type GivenAccessKind = "beta" | "grandfathered";
export type ProgramKind = "program_trial" | "program";

/** One active grant on the Free access list. */
export type FreeGrantRow = FreeGrant;

export interface OwnerGrantStore {
  giveAccess(input: {
    owner: string;
    orgId: string;
    kind: GivenAccessKind;
    reason: string;
    endsOn: string | null;
  }): Promise<{ outcome: GiveAccessOutcome; expiresAt: string | null }>;
  giveProgram(input: {
    owner: string;
    founderEmail: string;
    kind: ProgramKind;
    band: string;
    teacherCap: number | null;
    startsOn: string | null;
    endsOn: string | null;
    contractRef: string | null;
    reason: string | null;
  }): Promise<{ outcome: GiveProgramOutcome; expiresAt: string | null }>;
  extendProgram(input: {
    owner: string;
    founderEmail: string;
    endsOn: string;
  }): Promise<{ outcome: ExtendProgramOutcome; expiresAt: string | null }>;
  revokeProgram(input: {
    owner: string;
    founderEmail: string;
    reason: string | null;
  }): Promise<{ outcome: RevokeProgramOutcome; grantsRevoked: number }>;
  revokeAccess(input: { owner: string; grantId: string; reason: string | null }): Promise<{
    outcome: RevokeAccessOutcome;
    orgId: string | null;
    kind: string | null;
    founderProfileId: string | null;
  }>;
  listFreeAccess(owner: string): Promise<FreeGrantRow[]>;
}

function failure(fn: string, error: { code?: string }): Error {
  return new Error(`${fn}: ${error.code ?? "unknown"}`);
}

function pick<T extends string>(values: readonly T[], value: unknown, otherwise: T): T {
  return values.find((candidate) => candidate === value) ?? otherwise;
}

/** An argument the function has a default for: left out when there is no value. */
function optional<K extends string, V>(key: K, value: V | null): { [P in K]?: V } {
  return (value === null ? {} : { [key]: value }) as { [P in K]?: V };
}

export function createOwnerGrantStore(service: Client): OwnerGrantStore {
  return {
    async giveAccess({ owner, orgId, kind, reason, endsOn }) {
      const { data, error } = await service.rpc("owner_give_access", {
        p_owner: owner,
        p_org: orgId,
        p_kind: kind,
        p_reason: reason,
        ...optional("p_ends", endsOn),
      });
      if (error) throw failure("owner_give_access", error);
      const row = data?.[0];
      return {
        outcome: pick(GIVE_ACCESS_OUTCOMES, row?.outcome, "invalid"),
        expiresAt: row?.expires_at ?? null,
      };
    },

    async giveProgram(input) {
      const { data, error } = await service.rpc("owner_give_program", {
        p_owner: input.owner,
        p_founder_email: input.founderEmail,
        p_kind: input.kind,
        p_band: input.band,
        ...optional("p_teacher_cap", input.teacherCap),
        ...optional("p_starts", input.startsOn),
        ...optional("p_ends", input.endsOn),
        ...optional("p_contract_ref", input.contractRef),
        ...optional("p_reason", input.reason),
      });
      if (error) throw failure("owner_give_program", error);
      const row = data?.[0];
      return {
        outcome: pick(GIVE_PROGRAM_OUTCOMES, row?.outcome, "invalid"),
        expiresAt: row?.expires_at ?? null,
      };
    },

    async extendProgram({ owner, founderEmail, endsOn }) {
      const { data, error } = await service.rpc("owner_extend_program", {
        p_owner: owner,
        p_founder_email: founderEmail,
        p_ends: endsOn,
      });
      if (error) throw failure("owner_extend_program", error);
      const row = data?.[0];
      return {
        outcome: pick(EXTEND_OUTCOMES, row?.outcome, "unknown_founder"),
        expiresAt: row?.expires_at ?? null,
      };
    },

    async revokeProgram({ owner, founderEmail, reason }) {
      const { data, error } = await service.rpc("owner_revoke_program", {
        p_owner: owner,
        p_founder_email: founderEmail,
        ...optional("p_reason", reason),
      });
      if (error) throw failure("owner_revoke_program", error);
      const row = data?.[0];
      return {
        outcome: pick(REVOKE_PROGRAM_OUTCOMES, row?.outcome, "unknown_founder"),
        grantsRevoked: row?.grants_revoked ?? 0,
      };
    },

    async revokeAccess({ owner, grantId, reason }) {
      const { data, error } = await service.rpc("owner_revoke_access", {
        p_owner: owner,
        p_grant_id: grantId,
        ...optional("p_reason", reason),
      });
      if (error) throw failure("owner_revoke_access", error);
      const row = data?.[0];
      return {
        outcome: pick(REVOKE_ACCESS_OUTCOMES, row?.outcome, "not_found"),
        orgId: row?.org_id ?? null,
        kind: row?.kind ?? null,
        founderProfileId: row?.founder_profile_id ?? null,
      };
    },

    async listFreeAccess(owner) {
      const { data, error } = await service.rpc("owner_list_free_access", { p_owner: owner });
      if (error) throw failure("owner_list_free_access", error);
      return (data ?? []).map((row) => ({
        grantId: row.grant_id,
        orgId: row.org_id,
        workspaceName: row.workspace_name ?? "",
        founderProfileId: row.founder_profile_id ?? null,
        founderEmail: row.founder_email ?? null,
        kind: row.kind,
        teacherCap: row.teacher_cap ?? null,
        expiresAt: row.expires_at ?? null,
        grantedBy: row.granted_by ?? null,
        reason: row.reason ?? null,
        contractRef: row.contract_ref ?? null,
      }));
    },
  };
}
