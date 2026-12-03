import { handleOwnerDigest } from "@/lib/ownerDigest/digestRoute";
import { ownerDigestDeps } from "@/lib/ownerDigest/digestDeps";

/** Two database calls and one email per platform owner; Vercel Hobby allows up to 60 seconds. */
export const maxDuration = 60;

/**
 * pg_cron calls this once a day at 14:00 UTC (ADR 0021 §6, docs/05 §7.8): the owner digest, sent
 * to every platform owner, or to nobody on a day with nothing to report. POST only, with
 * `Authorization: Bearer <CRON_SECRET>`; any other method gets Next's 405. See
 * `handleOwnerDigest`.
 */
export async function POST(request: Request): Promise<Response> {
  return handleOwnerDigest(request, ownerDigestDeps());
}
