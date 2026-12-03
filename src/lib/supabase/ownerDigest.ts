import type { SupabaseClient } from "@supabase/supabase-js";
import type { DigestRow, DigestRecipient } from "@/lib/ownerDigest/digest";
import type { Database } from "./database.types";

/**
 * The daily owner digest's two database calls (#688, migration 20261206000300_audit_events).
 * Service role only. Errors name the function and the Postgres code and nothing else.
 */

type Client = SupabaseClient<Database>;

export interface OwnerDigestStore {
  /** What happened since `since`, by section. */
  rows(since: Date): Promise<DigestRow[]>;
  /** Every platform owner with an address. */
  recipients(): Promise<DigestRecipient[]>;
}

function failure(fn: string, error: { code?: string }): Error {
  return new Error(`${fn}: ${error.code ?? "unknown"}`);
}

export function createOwnerDigestStore(service: Client): OwnerDigestStore {
  return {
    async rows(since) {
      const { data, error } = await service.rpc("owner_digest_rows", {
        p_since: since.toISOString(),
      });
      if (error) throw failure("owner_digest_rows", error);
      // The generated types say string; the truth for most columns is string or null.
      return (data ?? []).map((row) => ({
        section: row.section,
        profileId: row.profile_id ?? null,
        label: row.label ?? null,
        detail: row.detail ?? null,
        at: row.at ?? null,
        total: row.total === null || row.total === undefined ? null : Number(row.total),
      }));
    },

    async recipients() {
      const { data, error } = await service.rpc("owner_digest_recipients");
      if (error) throw failure("owner_digest_recipients", error);
      return (data ?? [])
        .filter((row) => typeof row.email === "string" && row.email.length > 0)
        .map((row) => ({ profileId: row.profile_id, email: row.email }));
    },
  };
}
