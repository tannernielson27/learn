/**
 * Semester passes (#663, ADR 0020): Individual $69 or Team $199, one payment, five months, no
 * renewal, sold only to a founder holding a single-use code the owner issued
 * (`scripts/offer-code.mjs`). Never advertised and never a choice in the plan picker.
 *
 * Pure: no React, no Next, no Supabase. The Stripe types only. What a code is, and whether it may
 * be used, is the database's (`check_offer_code`); the pass itself is `grant_semester`'s.
 */
import type Stripe from "stripe";
import { WORKSPACE_PATH } from "@/lib/workspace/workspace";
import { PRICE_LOOKUP_KEYS, type Plan } from "./stripeConfig";

export const OFFERS = ["individual_semester", "team_semester"] as const;
export type Offer = (typeof OFFERS)[number];

/** The plan each offer buys. */
export const OFFER_PLANS: Readonly<Record<Offer, Plan>> = Object.freeze({
  individual_semester: "individual",
  team_semester: "team",
});

/** The one-time Stripe price of each offer (#660). */
export const OFFER_LOOKUP_KEYS: Readonly<Record<Offer, string>> = Object.freeze({
  individual_semester: PRICE_LOOKUP_KEYS.individual.semester,
  team_semester: PRICE_LOOKUP_KEYS.team.semester,
});

export function isOffer(value: unknown): value is Offer {
  return typeof value === "string" && (OFFERS as readonly string[]).includes(value);
}

/** Longer than any way of typing `SEM-XXXX-XXXX-XXXX`; the database clips to the same. */
export const OFFER_CODE_MAX = 64;

/**
 * The code a press sends, trimmed, or null for none or something too long to be one. Nothing
 * else is checked here: whether it is a code at all is the database's question, so a malformed
 * code and an unknown one are refused alike.
 */
export function parseOfferCodeInput(form: FormData): string | null {
  const value = form.get("code");
  if (typeof value !== "string") return null;
  const code = value.trim();
  return code.length > 0 && code.length <= OFFER_CODE_MAX ? code : null;
}

const RETURN_PATH = "/author/workspace/billing/return";

/**
 * The Checkout Session for a semester pass: one card payment for the offer's price. Card only,
 * so a completed session is a paid one (a bank debit would complete unpaid and need events this
 * webhook does not take). No trial and no promotion codes. The workspace and the code ride in the
 * session's metadata, which the webhook reads to grant the pass, and on the payment, for anyone
 * looking at it in Stripe.
 */
export function semesterCheckoutParams(input: {
  customerId: string;
  orgId: string;
  codeId: string;
  priceId: string;
  origin: string;
}): Stripe.Checkout.SessionCreateParams {
  const { customerId, orgId, codeId, priceId, origin } = input;
  const metadata = { org_id: orgId, offer_code_id: codeId };
  return {
    mode: "payment",
    customer: customerId,
    client_reference_id: orgId,
    line_items: [{ price: priceId, quantity: 1 }],
    allowed_payment_method_types: ["card"],
    consent_collection: { terms_of_service: "required" },
    metadata,
    payment_intent_data: { metadata },
    success_url: `${origin}${RETURN_PATH}?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}${WORKSPACE_PATH}`,
  };
}

/** What `grant_semester` is called with. */
export interface SemesterGrant {
  orgId: string;
  codeId: string;
  sessionId: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SESSION_ID = /^cs_(test|live)_[A-Za-z0-9]{1,250}$/;

/**
 * The pass a Checkout Session pays for, or null when it pays for none: it must be a payment
 * (not a subscription), paid, made for a code (`metadata.offer_code_id`), and for the workspace
 * it names twice (`metadata.org_id` and `client_reference_id`, both set by this app).
 */
export function semesterGrantOf(session: Stripe.Checkout.Session): SemesterGrant | null {
  if (session.mode !== "payment" || session.payment_status !== "paid") return null;
  const orgId = session.metadata?.org_id;
  const codeId = session.metadata?.offer_code_id;
  if (!orgId || !codeId || !UUID.test(orgId) || !UUID.test(codeId)) return null;
  if (session.client_reference_id !== orgId || !SESSION_ID.test(session.id)) return null;
  return { orgId, codeId, sessionId: session.id };
}
