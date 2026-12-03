/**
 * Start the free trial, subscribe, open the Customer Portal, and confirm a finished Checkout
 * (#519, ADR 0016 "One free trial per person and per workspace"). Everything a press on the
 * Billing section does, behind injected dependencies, so it is tested with Stripe and the
 * database faked. `checkoutDeps.ts` builds the real ones.
 *
 * Who is asking is never read from the request: the caller's account and workspace come from the
 * verified session (`requireAuthor` and `auth.getUser()`), and whether they started the workspace
 * is read again here (`founderId`) on every press. A hidden button is a courtesy; this is the
 * check.
 *
 * The contract with `syncWorkspaceBilling` (#518): one Stripe customer per workspace, made here
 * with `metadata.org_id` and `metadata.profile_id`, and reused for every later Checkout. Stripe
 * does not dedupe trials, so this asks `may_start_trial` before every Checkout and sends a trial
 * only when neither this person nor this workspace has had one.
 *
 * The plan and cadence (#661) arrive already checked (`parseCheckoutChoice` at the Server
 * Function): Individual or Team, monthly or yearly, never a semester. Their price is the lookup key
 * `PRICE_LOOKUP_KEYS` names. Before any Stripe call the workspace's teachers and pending
 * invitations are counted, and a plan too small for them is refused (`over_cap`).
 *
 * Errors carry no Stripe id and no key: what reaches the teacher is a `BillingRefusal`, and what
 * is logged is the step that failed and the error's type and code.
 */
import type Stripe from "stripe";
import { WORKSPACE_PATH } from "@/lib/workspace/workspace";
import { BILLING_TRIAL_DAYS, type BillingRefusal } from "./billingCopy";
import { overPlanCap, type CheckoutChoice } from "./plans";
import type { OfferCodeCheck } from "@/lib/supabase/offerCodes";
import type { OfferCodeAttempt } from "./offerCodeLimit";
import {
  OFFER_LOOKUP_KEYS,
  semesterCheckoutParams,
  semesterGrantOf,
  type SemesterGrant,
} from "./semester";
import type { BillingAllowance } from "./sessionLimit";
import { priceLookupKey, type Plan, type StripeConfig } from "./stripeConfig";
import {
  asCustomerId,
  syncWorkspaceBilling,
  type BillingStore,
  type StripeReader,
  type SyncLog,
  type SubscriptionStatus,
} from "./sync";

export const BILLING_RETURN_PATH = "/author/workspace/billing/return";
/** The query the workspace page reads to thank the teacher after a Checkout it confirmed. */
export const BILLING_CONFIRMED_QUERY = "billing=started";

/** Statuses that already have the workspace on a subscription: send them to the portal. */
const LIVE_STATUSES: readonly SubscriptionStatus[] = ["trialing", "active", "past_due"];

/** The part of the Stripe client this module uses, on top of the sync's two reads. */
export interface StripeBilling extends StripeReader {
  customers: StripeReader["customers"] & {
    create(
      params: Stripe.CustomerCreateParams,
      options?: Stripe.RequestOptions,
    ): Promise<Stripe.Customer>;
  };
  prices: {
    list(params: Stripe.PriceListParams): Promise<{ data: Stripe.Price[] }>;
  };
  checkout: {
    sessions: {
      create(params: Stripe.Checkout.SessionCreateParams): Promise<Stripe.Checkout.Session>;
      retrieve(id: string): Promise<Stripe.Checkout.Session>;
      list(params: Stripe.Checkout.SessionListParams): Promise<{ data: Stripe.Checkout.Session[] }>;
      expire(id: string): Promise<Stripe.Checkout.Session>;
    };
  };
  billingPortal: {
    sessions: {
      create(
        params: Stripe.BillingPortal.SessionCreateParams,
      ): Promise<Stripe.BillingPortal.Session>;
    };
  };
}

/** The signed-in teacher, from the verified session only. */
export interface BillingCaller {
  userId: string;
  email: string;
  orgId: string;
}

export interface BillingDeps {
  /** Null when Stripe is not set up on this deployment: nothing is opened. */
  config: StripeConfig | null;
  /** Built only when needed, and only with a config. */
  stripe: () => StripeBilling;
  /** The service-role store `syncWorkspaceBilling` writes through. */
  store: () => BillingStore;
  /** `orgs.founder_id` of the caller's workspace, read as the caller. */
  founderId: () => Promise<string | null>;
  /** One press counted against `billing_session`. */
  allow: () => Promise<BillingAllowance>;
  /**
   * The workspace's teachers plus its pending invitations, read as the caller, the count the
   * invitations are held to (#661). Null when it could not be read: nothing is opened.
   */
  teacherCount: () => Promise<number | null>;
  /** This site's origin, for the URLs Stripe sends the teacher back to. */
  origin: string;
  log: SyncLog;
  /**
   * `grant_semester` through the service role (#663), for the return from a paid semester
   * Checkout. Optional: without it the pass waits for the webhook.
   */
  grantSemester?: (grant: SemesterGrant) => Promise<"granted" | "already_granted">;
}

export type BillingOutcome =
  | { ok: true; url: string }
  | { ok: false; reason: BillingRefusal }
  /** The chosen plan holds fewer teachers than the workspace has, counting invitations. */
  | { ok: false; reason: "over_cap"; plan: Plan; teachers: number };

const refuse = (reason: BillingRefusal): BillingOutcome => ({ ok: false, reason });

/** What may be logged about a failed call: its type and code, never its message or a row. */
export function errorDetails(error: unknown): Record<string, unknown> {
  if (error && typeof error === "object") {
    const { type, code, name } = error as { type?: unknown; code?: unknown; name?: unknown };
    return { error: typeof type === "string" ? type : name, code };
  }
  return { error: "unknown" };
}

/**
 * The idempotency key of the one customer a workspace gets. Two presses (a double click, two
 * tabs) within Stripe's 24 hours make one customer, not two; after that the workspace's row names
 * the customer and nothing is created.
 */
export function customerIdempotencyKey(orgId: string): string {
  return `learn-workspace-customer-${orgId}`;
}

/** The rate limit and the founder check that come before any Stripe call. */
export async function admit(
  caller: BillingCaller,
  deps: Pick<BillingDeps, "config" | "allow" | "founderId">,
): Promise<BillingRefusal | null> {
  if (!deps.config) return "not_configured";
  const allowance = await deps.allow();
  if (allowance === "rate_limited") return "rate_limited";
  if (allowance !== "ok") return "failed";
  const founder = await deps.founderId();
  return founder !== null && founder === caller.userId ? null : "not_founder";
}

/**
 * Builds the Checkout Session's parameters. The trial and its end behaviour are present only
 * when `trial` is true; nothing else depends on it. No `allow_promotion_codes` (ADR 0016).
 */
export function checkoutParams(input: {
  customerId: string;
  orgId: string;
  priceId: string;
  trial: boolean;
  origin: string;
}): Stripe.Checkout.SessionCreateParams {
  const { customerId, orgId, priceId, trial, origin } = input;
  return {
    mode: "subscription",
    customer: customerId,
    client_reference_id: orgId,
    line_items: [{ price: priceId, quantity: 1 }],
    payment_method_collection: "always",
    consent_collection: { terms_of_service: "required" },
    subscription_data: {
      metadata: { org_id: orgId },
      ...(trial
        ? {
            trial_period_days: BILLING_TRIAL_DAYS,
            trial_settings: { end_behavior: { missing_payment_method: "cancel" } },
          }
        : {}),
    },
    success_url: `${origin}${BILLING_RETURN_PATH}?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}${WORKSPACE_PATH}`,
  };
}

/**
 * Expires every Checkout Session still open for the customer, so only the newest one can be
 * paid. Stripe keeps a session open for 24 hours; this customer belongs to one workspace only.
 */
async function expireOpenCheckouts(stripe: StripeBilling, customerId: string): Promise<void> {
  const open = await stripe.checkout.sessions.list({
    customer: customerId,
    status: "open",
    limit: 100,
  });
  for (const session of open.data) {
    await stripe.checkout.sessions.expire(session.id);
  }
}

/**
 * Start the free trial, or subscribe: a Checkout Session for the caller's workspace on the chosen
 * plan and cadence, with a trial only when `may_start_trial` says so. Refused for anyone but the
 * person who started the workspace, for a plan too small for the workspace, and for a workspace
 * already on a subscription.
 */
export async function startCheckout(
  caller: BillingCaller,
  choice: CheckoutChoice,
  deps: BillingDeps,
): Promise<BillingOutcome> {
  const refused = await admit(caller, deps);
  if (refused) return refuse(refused);

  // Before Stripe is asked anything: a plan that cannot hold the workspace is never sold.
  const teachers = await deps.teacherCount().catch(() => null);
  if (teachers === null) {
    deps.log("checkout refused: the teachers could not be counted", { org: caller.orgId });
    return refuse("failed");
  }
  if (overPlanCap(choice.plan, teachers)) {
    return { ok: false, reason: "over_cap", plan: choice.plan, teachers };
  }
  const lookupKey = priceLookupKey(choice.plan, choice.cadence);

  const progress = { step: "reading the workspace's billing" };
  try {
    const stripe = deps.stripe();
    const store = deps.store();
    const prepared = await workspaceCustomer(caller, deps, stripe, store, progress);
    if (!prepared.ok) return refuse(prepared.reason);
    const { customerId } = prepared;

    progress.step = "asking whether a trial may start";
    const trial = await store.mayStartTrial(caller.userId, caller.orgId);

    progress.step = "finding the price";
    const priceId = await activePriceId(stripe, lookupKey);
    if (!priceId) {
      deps.log("checkout refused: no active price has the lookup key", {
        lookupKey,
      });
      return refuse("failed");
    }

    // A Checkout page left open in another tab could still be paid, and a second subscription
    // would bill the workspace twice. The sync above has already seen any page that was paid, so
    // what is still open is closed before a new one is made.
    progress.step = "closing earlier Checkout pages";
    await expireOpenCheckouts(stripe, customerId);

    progress.step = "creating the Checkout Session";
    const session = await stripe.checkout.sessions.create(
      checkoutParams({
        customerId,
        orgId: caller.orgId,
        priceId,
        trial,
        origin: deps.origin,
      }),
    );
    if (!session.url) return refuse("failed");
    return { ok: true, url: session.url };
  } catch (error) {
    deps.log(`checkout failed while ${progress.step}`, {
      org: caller.orgId,
      ...errorDetails(error),
    });
    return refuse("failed");
  }
}

/** The id of the active price with the lookup key, or null when Stripe has none. */
export async function activePriceId(
  stripe: Pick<StripeBilling, "prices">,
  lookupKey: string,
): Promise<string | null> {
  const prices = await stripe.prices.list({ lookup_keys: [lookupKey], active: true, limit: 1 });
  return prices.data[0]?.id ?? null;
}

/**
 * The workspace's one Stripe customer, made now if it has none, with its row synced so a
 * subscription Stripe has and the row does not yet show is seen. Refused (`live`) for a workspace
 * already on a subscription, before and after the sync, and `failed` for a customer that belongs
 * to another workspace. `progress.step` names what is being done, for the caller's log.
 */
async function workspaceCustomer(
  caller: BillingCaller,
  deps: Pick<BillingDeps, "log">,
  stripe: StripeBilling,
  store: BillingStore,
  progress: { step: string },
): Promise<
  { ok: true; customerId: string } | { ok: false; reason: "already_subscribed" | "failed" }
> {
  const existing = await store.findByOrg(caller.orgId);
  if (existing?.status && LIVE_STATUSES.includes(existing.status)) {
    return { ok: false, reason: "already_subscribed" };
  }

  let customerId = existing?.stripe_customer_id ?? null;
  if (!customerId) {
    progress.step = "creating the customer";
    const created = await stripe.customers.create(
      {
        ...(caller.email ? { email: caller.email } : {}),
        metadata: { org_id: caller.orgId, profile_id: caller.userId },
      },
      { idempotencyKey: customerIdempotencyKey(caller.orgId) },
    );
    customerId = created.id;
  }

  // Writes the row now, so it exists before the webhook, and so a subscription Stripe has and
  // the row does not yet show is seen before a second one is started.
  progress.step = "syncing the workspace";
  const synced = await syncWorkspaceBilling(customerId, { stripe, store, log: deps.log });
  if (synced.kind !== "written" && synced.kind !== "unchanged") {
    deps.log("checkout refused: the customer does not belong to this workspace", {
      org: caller.orgId,
      outcome: synced.kind,
    });
    return { ok: false, reason: "failed" };
  }
  const current = await store.findByOrg(caller.orgId);
  if (current?.status && LIVE_STATUSES.includes(current.status)) {
    return { ok: false, reason: "already_subscribed" };
  }
  return { ok: true, customerId };
}

/** What a semester code press needs on top of the Billing section's buttons (#663). */
export interface SemesterDeps extends BillingDeps {
  /** One submission counted against this network (`takeOfferCodeAttempt`). */
  allowCode: () => Promise<OfferCodeAttempt>;
  /** `check_offer_code` for the verified account, through the service role. */
  checkCode: (userId: string, code: string) => Promise<OfferCodeCheck>;
}

/**
 * Have a code? (#663, ADR 0020): a Checkout Session that sells the code's semester pass to the
 * caller's workspace, one payment, no trial. In order: the network's budget, so a refusal there
 * is the same for every code; then the database, which checks the code, the account (the person
 * who started the workspace) and the workspace (no live subscription), and answers yes or no;
 * then the teacher's own Checkout budget, and Stripe, reusing the workspace's customer exactly as
 * `startCheckout` does. Every refusal about the code is `code_refused`, one sentence. The code is
 * marked used only when the payment lands (`grant_semester`, from the webhook).
 */
export async function startSemesterCheckout(
  caller: BillingCaller,
  code: string | null,
  deps: SemesterDeps,
): Promise<BillingOutcome> {
  const attempt = await deps.allowCode();
  if (!attempt.ok) return refuse(attempt.reason === "rate_limited" ? "rate_limited" : "failed");
  if (!deps.config) return refuse("not_configured");
  if (code === null) return refuse("code_refused");

  const checked = await deps
    .checkCode(caller.userId, code)
    .catch((): OfferCodeCheck => ({ status: "unavailable" }));
  if (checked.status === "refused") return refuse("code_refused");
  if (checked.status !== "ok") return refuse("failed");

  const allowance = await deps.allow();
  if (allowance === "rate_limited") return refuse("rate_limited");
  if (allowance !== "ok") return refuse("failed");

  const lookupKey = OFFER_LOOKUP_KEYS[checked.offer];
  const progress = { step: "reading the workspace's billing" };
  try {
    const stripe = deps.stripe();
    const prepared = await workspaceCustomer(caller, deps, stripe, deps.store(), progress);
    // A subscription that started meanwhile: the code cannot be used, as the database says.
    if (!prepared.ok) {
      return refuse(prepared.reason === "already_subscribed" ? "code_refused" : prepared.reason);
    }
    const { customerId } = prepared;

    progress.step = "finding the price";
    const priceId = await activePriceId(stripe, lookupKey);
    if (!priceId) {
      deps.log("semester checkout refused: no active price has the lookup key", { lookupKey });
      return refuse("failed");
    }

    // Only the newest Checkout page can be paid, as for a subscription.
    progress.step = "closing earlier Checkout pages";
    await expireOpenCheckouts(stripe, customerId);

    progress.step = "creating the Checkout Session";
    const session = await stripe.checkout.sessions.create(
      semesterCheckoutParams({
        customerId,
        orgId: caller.orgId,
        codeId: checked.codeId,
        priceId,
        origin: deps.origin,
      }),
    );
    if (!session.url) return refuse("failed");
    return { ok: true, url: session.url };
  } catch (error) {
    deps.log(`semester checkout failed while ${progress.step}`, {
      org: caller.orgId,
      ...errorDetails(error),
    });
    return refuse("failed");
  }
}

/**
 * Manage billing: a Customer Portal session for the caller's workspace's customer, where the
 * card, the invoices and cancelling live. The person who started the workspace only.
 */
export async function openPortal(
  caller: BillingCaller,
  deps: BillingDeps,
): Promise<BillingOutcome> {
  const refused = await admit(caller, deps);
  if (refused) return refuse(refused);
  try {
    const row = await deps.store().findByOrg(caller.orgId);
    if (!row) return refuse("no_customer");
    const session = await deps.stripe().billingPortal.sessions.create({
      customer: row.stripe_customer_id,
      return_url: `${deps.origin}${WORKSPACE_PATH}`,
    });
    return { ok: true, url: session.url };
  } catch (error) {
    deps.log("portal failed", { org: caller.orgId, ...errorDetails(error) });
    return refuse("failed");
  }
}

const CHECKOUT_SESSION_ID = /^cs_(test|live)_[A-Za-z0-9]{1,250}$/;

/**
 * Back from Checkout: the session is fetched from Stripe, never trusted from the URL, and must be
 * one made for the caller's own workspace and finished. Then the workspace is synced at once, so
 * the page is right before the webhook lands. `ignored` for anything else, which says nothing
 * about the session: the page simply goes back to the workspace.
 */
export async function confirmCheckoutReturn(
  sessionId: string,
  caller: Pick<BillingCaller, "orgId">,
  deps: Pick<BillingDeps, "config" | "stripe" | "store" | "log" | "grantSemester">,
): Promise<"confirmed" | "ignored"> {
  if (!deps.config || !CHECKOUT_SESSION_ID.test(sessionId)) return "ignored";
  try {
    const stripe = deps.stripe();
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    if (session.client_reference_id !== caller.orgId) {
      deps.log("checkout return for another workspace", { org: caller.orgId });
      return "ignored";
    }
    const customerId = asCustomerId(session.customer);
    if (!customerId || session.status !== "complete") return "ignored";
    const synced = await syncWorkspaceBilling(customerId, {
      stripe,
      store: deps.store(),
      log: deps.log,
    });
    const ours =
      (synced.kind === "written" || synced.kind === "unchanged") && synced.orgId === caller.orgId;
    if (!ours) return "ignored";
    // A paid semester pass (#663): granted now, so the page shows it before the webhook lands.
    // The same call the webhook makes, and a no-op for whichever comes second.
    const grant = semesterGrantOf(session);
    if (grant && deps.grantSemester) await deps.grantSemester(grant);
    return "confirmed";
  } catch (error) {
    deps.log("checkout return failed", { org: caller.orgId, ...errorDetails(error) });
    return "ignored";
  }
}

/**
 * Whether the page offers the free trial rather than Subscribe. Asked only for the person who
 * started the workspace, and only with Stripe set up. A database that cannot answer offers
 * Subscribe; `startCheckout` asks again either way, and it alone decides.
 */
export async function trialOnOffer(
  caller: Pick<BillingCaller, "userId" | "orgId">,
  deps: Pick<BillingDeps, "config" | "store" | "log">,
): Promise<boolean> {
  if (!deps.config) return false;
  try {
    return await deps.store().mayStartTrial(caller.userId, caller.orgId);
  } catch (error) {
    deps.log("may_start_trial could not answer for the page", {
      org: caller.orgId,
      ...errorDetails(error),
    });
    return false;
  }
}
