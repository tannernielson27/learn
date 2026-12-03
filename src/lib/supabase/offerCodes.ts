import type { SupabaseClient } from "@supabase/supabase-js";
import { isOffer, OFFER_CODE_MAX, type Offer, type SemesterGrant } from "@/lib/billing/semester";
import type { Database } from "./database.types";

type Client = SupabaseClient<Database>;

/** `check_offer_code`'s one refusal, whatever the reason. */
const REFUSED = "PT403";

/**
 * - `ok`: the code may buy `offer` for the account's workspace now.
 * - `refused`: anything else about the code, the account or the workspace. Nothing more is known,
 *   by design.
 * - `unavailable`: the database did not answer. Nothing is known about the code.
 */
export type OfferCodeCheck =
  | { status: "ok"; codeId: string; offer: Offer }
  | { status: "refused" }
  | { status: "unavailable" };

/**
 * Checks a semester code (#663) with the service-role client, the only role granted
 * `check_offer_code`, for `userId`, which must be the account this request's session belongs to
 * as Supabase Auth verified it, never an id the request carried.
 */
export async function checkOfferCode(
  service: Client,
  userId: string,
  code: string,
): Promise<OfferCodeCheck> {
  const { data, error } = await service.rpc("check_offer_code", {
    p_user: userId,
    p_code: code.slice(0, OFFER_CODE_MAX),
  });
  if (error?.code === REFUSED) return { status: "refused" };
  const row = data?.[0];
  if (error || !row || !isOffer(row.offer)) {
    // The code and nothing else: never the typed code, the account or the error's message.
    console.error("[billing] checking a semester code failed", { code: error?.code });
    return { status: "unavailable" };
  }
  return { status: "ok", codeId: row.code_id, offer: row.offer };
}

/**
 * Grants the semester pass a paid Checkout Session bought (`grant_semester`), through the
 * service-role client. Idempotent on the session id: `already_granted` the second time. Throws on
 * any error, so the webhook answers 500 and Stripe retries.
 */
export async function grantSemesterPass(
  service: Client,
  grant: SemesterGrant,
): Promise<"granted" | "already_granted"> {
  const { data, error } = await service.rpc("grant_semester", {
    p_org: grant.orgId,
    p_code_id: grant.codeId,
    p_checkout_session_id: grant.sessionId,
  });
  if (error) throw new Error(`grant_semester failed (${error.code ?? "no code"})`);
  return data === "already_granted" ? "already_granted" : "granted";
}
