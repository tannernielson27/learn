/**
 * Switch plans from the Billing section (#662, ADR 0020): Individual to Team, monthly to annual,
 * or Individual monthly to Team annual. Behind injected dependencies, so it is tested with Stripe
 * and the database faked; `checkoutDeps.ts` builds the real ones.
 *
 * In order: Stripe set up, one press counted (`takeBillingSession`), the caller is the person who
 * started the workspace (read again here), then the decision (`decidePlanChange`) on the
 * workspace's stored row, so a refusal it can see costs no Stripe call. Only then is the
 * subscription read from Stripe and the decision made again on what Stripe says, the price found
 * by its lookup key, and the one item's price swapped. The workspace is synced at once, so the
 * page and `private.org_plan` (the teacher cap) follow before the webhook lands.
 *
 * `payment_behavior` is `pending_if_incomplete` for a paying subscription: when the invoice an
 * annual switch makes cannot be paid, Stripe holds the change as a pending update and the
 * workspace stays on the plan it paid for, rather than moving to the bigger plan with a past-due
 * invoice. Only the parameters pending updates accept are sent (no metadata). During a free trial
 * nothing is charged, so there is no payment to wait for: `allow_incomplete`, Stripe's default.
 * No `trial_end` is sent either way, so a trial keeps its end date.
 */
import type Stripe from "stripe";
import {
  activePriceId,
  admit,
  errorDetails,
  type BillingCaller,
  type BillingDeps,
} from "./checkout";
import type { BillingRefusal } from "./billingCopy";
import {
  choiceOfLookupKey,
  decidePlanChange,
  type LiveSubscription,
  type PlanChangeRefusal,
} from "./planChange";
import type { CheckoutChoice } from "./plans";
import { priceLookupKey } from "./stripeConfig";
import {
  asCustomerId,
  syncWorkspaceBilling,
  type StripeReader,
  type WorkspaceBillingRow,
} from "./sync";

/** The part of the Stripe client a plan change uses, on top of the sync's two reads. */
export interface StripePlanChanger extends StripeReader {
  subscriptions: StripeReader["subscriptions"] & {
    retrieve(id: string, params?: Stripe.SubscriptionRetrieveParams): Promise<Stripe.Subscription>;
    update(id: string, params: Stripe.SubscriptionUpdateParams): Promise<Stripe.Subscription>;
  };
  prices: {
    list(params: Stripe.PriceListParams): Promise<{ data: Stripe.Price[] }>;
  };
}

export interface PlanChangeDeps extends Pick<
  BillingDeps,
  "config" | "store" | "founderId" | "allow" | "log"
> {
  stripe: () => StripePlanChanger;
}

export type PlanChangeOutcome =
  | { ok: true; choice: CheckoutChoice }
  | {
      ok: false;
      /** `payment_pending`: Stripe holds the change until an unpaid invoice is paid. */
      reason: BillingRefusal | PlanChangeRefusal | "payment_pending";
    };

function fromRow(row: WorkspaceBillingRow | null): LiveSubscription | null {
  if (!row?.status || !row.stripe_subscription_id) return null;
  return {
    status: row.status,
    cancelAtPeriodEnd: row.cancel_at_period_end,
    lookupKey: row.price_lookup_key,
  };
}

/** Stripe's subscription as the decision reads it. Any `cancel_at` counts as not renewing. */
function fromStripe(subscription: Stripe.Subscription): LiveSubscription {
  return {
    status: subscription.status as LiveSubscription["status"],
    cancelAtPeriodEnd: subscription.cancel_at_period_end || subscription.cancel_at != null,
    lookupKey: subscription.items.data[0]?.price.lookup_key ?? null,
  };
}

export async function changePlan(
  caller: BillingCaller,
  target: CheckoutChoice,
  deps: PlanChangeDeps,
): Promise<PlanChangeOutcome> {
  const refused = await admit(caller, deps);
  if (refused) return { ok: false, reason: refused };

  const progress = { step: "reading the workspace's billing" };
  try {
    const store = deps.store();
    const row = await store.findByOrg(caller.orgId);
    const stored = decidePlanChange(fromRow(row), target);
    if (!stored.ok) return stored;
    // fromRow returned a subscription, so both are set.
    const customerId = row!.stripe_customer_id;
    const subscriptionId = row!.stripe_subscription_id!;

    progress.step = "reading the subscription";
    const stripe = deps.stripe();
    const subscription = await stripe.subscriptions.retrieve(subscriptionId, {
      expand: ["items.data.price"],
    });
    if (asCustomerId(subscription.customer) !== customerId) {
      deps.log("plan change refused: the subscription belongs to another customer", {
        org: caller.orgId,
      });
      return { ok: false, reason: "failed" };
    }
    if (subscription.items.data.length !== 1) {
      deps.log("plan change refused: the subscription does not have exactly one item", {
        org: caller.orgId,
        items: subscription.items.data.length,
      });
      return { ok: false, reason: "failed" };
    }
    const decision = decidePlanChange(fromStripe(subscription), target);
    if (!decision.ok) return decision;

    progress.step = "finding the price";
    const lookupKey = priceLookupKey(target.plan, target.cadence);
    const priceId = await activePriceId(stripe, lookupKey);
    if (!priceId) {
      deps.log("plan change refused: no active price has the lookup key", { lookupKey });
      return { ok: false, reason: "failed" };
    }

    progress.step = "updating the subscription";
    const updated = await stripe.subscriptions.update(subscription.id, {
      items: [{ id: subscription.items.data[0].id, price: priceId }],
      proration_behavior: decision.proration,
      payment_behavior:
        subscription.status === "trialing" ? "allow_incomplete" : "pending_if_incomplete",
    });
    if (updated.pending_update) {
      deps.log("plan change pending: the invoice was not paid", { org: caller.orgId });
      return { ok: false, reason: "payment_pending" };
    }

    try {
      await syncWorkspaceBilling(customerId, { stripe, store, log: deps.log });
    } catch (error) {
      deps.log("plan changed, but the workspace could not be synced", {
        org: caller.orgId,
        ...errorDetails(error),
      });
    }
    return { ok: true, choice: target };
  } catch (error) {
    deps.log(`plan change failed while ${progress.step}`, {
      org: caller.orgId,
      ...errorDetails(error),
    });
    return { ok: false, reason: "failed" };
  }
}

/**
 * The plan and cadence of the workspace's subscription, for the Billing section's words and
 * buttons: read from the stored row through the service role, null for none, a semester or an
 * unknown price, without Stripe set up, or when the row cannot be read. `changePlan` reads Stripe
 * again before anything changes.
 */
export async function currentSubscriptionChoice(
  orgId: string,
  deps: Pick<PlanChangeDeps, "config" | "store" | "log">,
): Promise<CheckoutChoice | null> {
  if (!deps.config) return null;
  try {
    const row = await deps.store().findByOrg(orgId);
    return choiceOfLookupKey(row?.price_lookup_key ?? null);
  } catch (error) {
    deps.log("the subscription's plan could not be read for the page", {
      org: orgId,
      ...errorDetails(error),
    });
    return null;
  }
}
