import type { SupabaseClient } from "@supabase/supabase-js";
import { canonicalSiteOrigin, type RequestHeaders } from "@/lib/http/siteOrigin";
import type { Database } from "@/lib/supabase/database.types";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import { checkOfferCode, grantSemesterPass } from "@/lib/supabase/offerCodes";
import { countTeachersAndPendingInvites, readFounderId } from "@/lib/supabase/workspace";
import { supabaseBillingStore } from "./billingStore";
import type { PlanChangeDeps } from "./changePlan";
import type { BillingDeps, SemesterDeps } from "./checkout";
import { takeOfferCodeAttempt } from "./offerCodeLimit";
import { takeBillingSession } from "./sessionLimit";
import { createStripeClient, stripeConfigFromEnv } from "./stripe";

/**
 * The real dependencies of the Billing section (#519): the one Stripe client (`stripe.ts`), the
 * sync's service-role store, the founder and the teacher count read as the signed-in teacher, the
 * shared rate limiter, and the canonical origin (`SITE_URL` in production), never one the request names. Nothing is
 * built until a step needs it, and nothing at all without a Stripe config.
 */
/**
 * The part a page needs: the config, the store and the log, for `trialOnOffer` and
 * `confirmCheckoutReturn`. No rate limit and no founder read: neither opens anything.
 */
export function billingReadDeps(): Pick<
  BillingDeps,
  "config" | "stripe" | "store" | "log" | "grantSemester"
> {
  const config = stripeConfigFromEnv();
  return {
    config,
    stripe: () => {
      if (!config) throw new Error("billing is not configured");
      return createStripeClient(config);
    },
    store: () => supabaseBillingStore(createSupabaseServiceClient()),
    log,
    // The return from a paid semester Checkout grants at once (#663); the webhook does the same.
    grantSemester: (grant) => grantSemesterPass(createSupabaseServiceClient(), grant),
  };
}

const log: BillingDeps["log"] = (message, details) => console.warn(`[billing] ${message}`, details);

export function billingDeps(input: {
  supabase: SupabaseClient<Database>;
  orgId: string;
  userId: string;
  requestHeaders: RequestHeaders;
}): BillingDeps {
  return {
    ...billingReadDeps(),
    founderId: () => readFounderId(input.supabase, input.orgId),
    allow: () => takeBillingSession(input.userId),
    teacherCount: () => countTeachersAndPendingInvites(input.supabase),
    origin: canonicalSiteOrigin(input.requestHeaders),
  };
}

/**
 * Have a code? (#663): the Billing section's dependencies, plus the per-network limit on the
 * shared store (`takeOfferCodeAttempt`, keyed on the address the platform reports) and
 * `check_offer_code` through the service-role client, the only role granted it, for the account
 * Supabase Auth verified.
 */
export function semesterDeps(
  input: Parameters<typeof billingDeps>[0] & { requestHeaders: Pick<Headers, "get" | "has"> },
): SemesterDeps {
  return {
    ...billingDeps(input),
    allowCode: () => takeOfferCodeAttempt(input.requestHeaders),
    checkCode: (userId, code) => checkOfferCode(createSupabaseServiceClient(), userId, code),
  };
}

/**
 * Switching plans (#662): the Billing section's founder read, rate limit (`takeBillingSession`),
 * store and log, with the full Stripe client, which also updates the subscription.
 */
export function planChangeDeps(input: Parameters<typeof billingDeps>[0]): PlanChangeDeps {
  const { config, store, log: logTo, founderId, allow } = billingDeps(input);
  return {
    config,
    store,
    log: logTo,
    founderId,
    allow,
    stripe: () => {
      if (!config) throw new Error("billing is not configured");
      return createStripeClient(config);
    },
  };
}
