import type { SupabaseClient } from "@supabase/supabase-js";
import type { Destination } from "@/lib/owner/addPersonState";
import type { PersonRow } from "@/lib/owner/people";
import type { Database } from "./database.types";

/**
 * The owner's database calls (#687, migration 20261207000200_platform_owners). Service role only:
 * each function is granted to `service_role` and nobody else, and each checks the owner id it is
 * given against `private.platform_owners` again.
 *
 * Errors name the function and the Postgres code and nothing else, so callers can log them.
 */

type Client = SupabaseClient<Database>;

/** `owner_add_person`'s answers. Anything else it might send is read as `invalid`. */
export const ADD_PERSON_OUTCOMES = [
  "added",
  "already_added",
  "not_owner",
  "no_account",
  "student",
  "already_teaches",
  "invalid",
] as const;
export type AddPersonOutcome = (typeof ADD_PERSON_OUTCOMES)[number];

export interface OwnerStore {
  isPlatformOwner(profileId: string): Promise<boolean>;
  listPeople(query: {
    owner: string;
    search: string;
    limit: number;
    offset: number;
  }): Promise<{ rows: PersonRow[]; total: number }>;
  addPerson(input: {
    owner: string;
    email: string;
    name: string;
    destination: Destination;
    reason: string | null;
  }): Promise<{ outcome: AddPersonOutcome; profileId: string | null; orgId: string | null }>;
}

function failure(fn: string, error: { code?: string }): Error {
  return new Error(`${fn}: ${error.code ?? "unknown"}`);
}

function outcomeOf(value: unknown): AddPersonOutcome {
  return ADD_PERSON_OUTCOMES.find((outcome) => outcome === value) ?? "invalid";
}

export function createOwnerStore(service: Client): OwnerStore {
  return {
    async isPlatformOwner(profileId) {
      const { data, error } = await service.rpc("is_platform_owner", { p_profile: profileId });
      if (error) throw failure("is_platform_owner", error);
      return data === true;
    },

    async listPeople({ owner, search, limit, offset }) {
      const { data, error } = await service.rpc("owner_list_people", {
        p_owner: owner,
        ...(search ? { p_search: search } : {}),
        p_limit: limit,
        p_offset: offset,
      });
      if (error) throw failure("owner_list_people", error);
      const rows = (data ?? []) as PersonRow[];
      return { rows, total: Number(rows[0]?.total_count ?? 0) };
    },

    async addPerson({ owner, email, name, destination, reason }) {
      const { data, error } = await service.rpc("owner_add_person", {
        p_owner: owner,
        p_email: email,
        p_name: name,
        p_destination: destination,
        ...(reason ? { p_reason: reason } : {}),
      });
      if (error) throw failure("owner_add_person", error);
      const row = data?.[0];
      return {
        outcome: outcomeOf(row?.outcome),
        profileId: row?.profile_id ?? null,
        orgId: row?.org_id ?? null,
      };
    },
  };
}
