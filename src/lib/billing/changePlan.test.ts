import type Stripe from "stripe";
import { describe, expect, it, vi } from "vitest";
import {
  changePlan,
  currentSubscriptionChoice,
  type PlanChangeDeps,
  type StripePlanChanger,
} from "./changePlan";
import type { BillingCaller } from "./checkout";
import type { CheckoutChoice } from "./plans";
import type { BillingAllowance } from "./sessionLimit";
import { PRICE_LOOKUP_KEYS, type StripeConfig } from "./stripeConfig";
import type { SubscriptionStatus, WorkspaceBillingRow } from "./sync";
import { CUSTOMER, ORG, PROFILE, customer, fakeStore, subscription } from "./testing/fakes";

/**
 * Switching plans (#662), below Next: Stripe and the database are fakes, the decision and the
 * sync are the real ones. No key and no network. Pinned: only the person who started the
 * workspace switches, only upgrades are made, a refusal never reaches `subscriptions.update`, and
 * the one item's price is swapped with the proration the decision chose and the trial left alone.
 */

const CONFIG: StripeConfig = {
  secretKey: "sk_test_fake",
  webhookSecret: "whsec_f",
  livemode: false,
};
const FOUNDER: BillingCaller = { userId: PROFILE, email: "founder@school.test", orgId: ORG };
const COLLEAGUE: BillingCaller = { ...FOUNDER, userId: "9e1d2c3b-4a5f-4e6d-8c7b-0a1b2c3d4e5f" };
const SUB = "sub_Test01";

const TM: CheckoutChoice = { plan: "team", cadence: "month" };
const TY: CheckoutChoice = { plan: "team", cadence: "year" };
const IM: CheckoutChoice = { plan: "individual", cadence: "month" };
const IY: CheckoutChoice = { plan: "individual", cadence: "year" };
const keyOf = (choice: CheckoutChoice) => PRICE_LOOKUP_KEYS[choice.plan][choice.cadence];
const priceIdOf = (lookupKey: string) => `price_${lookupKey}`;

function row(overrides: Partial<WorkspaceBillingRow> = {}): WorkspaceBillingRow {
  return {
    org_id: ORG,
    stripe_customer_id: CUSTOMER,
    stripe_subscription_id: SUB,
    status: "active",
    price_lookup_key: keyOf(IM),
    current_period_end: "2026-11-04T00:00:00.000Z",
    trial_end: null,
    cancel_at_period_end: false,
    billing_email: "founder@school.test",
    livemode: false,
    ...overrides,
  };
}

function setup(
  options: {
    current?: CheckoutChoice;
    status?: SubscriptionStatus;
    stripeOverrides?: Partial<Stripe.Subscription>;
    /** What the stored row says, when it differs from Stripe (a webhook not yet landed). */
    stored?: Partial<WorkspaceBillingRow> | null;
    founder?: string | null;
    allow?: BillingAllowance;
    config?: StripeConfig | null;
    prices?: boolean;
    pendingUpdate?: boolean;
    updateFails?: boolean;
  } = {},
) {
  const current = options.current ?? IM;
  const status = options.status ?? "active";
  let live = subscription({
    status,
    trial_end: status === "trialing" ? 1_793_750_400 : null,
    lookupKey: keyOf(current),
    ...options.stripeOverrides,
  });
  const stored =
    options.stored === null
      ? []
      : [
          row({
            status,
            price_lookup_key: keyOf(current),
            trial_end: status === "trialing" ? "2026-11-04T00:00:00.000Z" : null,
            ...options.stored,
          }),
        ];
  const db = fakeStore(stored);
  const updates: { id: string; params: Stripe.SubscriptionUpdateParams }[] = [];
  const stripe = {
    customers: { retrieve: vi.fn(async () => customer()) },
    subscriptions: {
      list: vi.fn(async () => ({ data: [live] })),
      retrieve: vi.fn(async () => live),
      update: vi.fn(async (id: string, params: Stripe.SubscriptionUpdateParams) => {
        updates.push({ id, params });
        if (options.updateFails)
          throw Object.assign(new Error("card"), { type: "StripeCardError" });
        const price = params.items?.[0]?.price as string;
        if (options.pendingUpdate) {
          return { ...live, pending_update: { expires_at: 1 } } as unknown as Stripe.Subscription;
        }
        live = subscription({
          status,
          trial_end: live.trial_end,
          lookupKey: price.replace(/^price_/, ""),
        });
        return live;
      }),
    },
    prices: {
      list: vi.fn(async (params: Stripe.PriceListParams) => ({
        data:
          options.prices === false
            ? []
            : ([{ id: priceIdOf(params.lookup_keys![0]) }] as Stripe.Price[]),
      })),
    },
  } satisfies StripePlanChanger;
  const allow = vi.fn(async () => options.allow ?? "ok");
  const log = vi.fn();
  const deps: PlanChangeDeps = {
    config: options.config === undefined ? CONFIG : options.config,
    stripe: () => stripe,
    store: () => db.store,
    founderId: async () => (options.founder === undefined ? PROFILE : options.founder),
    allow,
    log,
  };
  return { deps, stripe, db, updates, allow, log };
}

describe("changePlan: what it sends Stripe", () => {
  it.each([
    [IM, TM, "create_prorations"],
    [IM, IY, "always_invoice"],
    [IM, TY, "always_invoice"],
    [IY, TY, "always_invoice"],
    [TM, TY, "always_invoice"],
  ] as const)("%j -> %j swaps the one item's price, %s", async (current, target, proration) => {
    const { deps, updates, stripe, db } = setup({ current });
    expect(await changePlan(FOUNDER, target, deps)).toEqual({ ok: true, choice: target });
    expect(stripe.prices.list).toHaveBeenCalledWith({
      lookup_keys: [keyOf(target)],
      active: true,
      limit: 1,
    });
    expect(updates).toEqual([
      {
        id: SUB,
        params: {
          items: [{ id: "si_Test01", price: priceIdOf(keyOf(target)) }],
          proration_behavior: proration,
          payment_behavior: "pending_if_incomplete",
        },
      },
    ]);
    // Synced at once, so the page and private.org_plan follow before the webhook lands.
    expect(db.rows.get(ORG)?.price_lookup_key).toBe(keyOf(target));
  });

  it("keeps a trial's end date: no trial_end is sent, and nothing can be charged", async () => {
    const { deps, updates, db } = setup({ status: "trialing" });
    expect(await changePlan(FOUNDER, TY, deps)).toEqual({ ok: true, choice: TY });
    const params = updates[0].params;
    expect(params).not.toHaveProperty("trial_end");
    expect(params).not.toHaveProperty("trial_from_plan");
    expect(params).toMatchObject({
      proration_behavior: "always_invoice",
      payment_behavior: "allow_incomplete",
    });
    expect(db.rows.get(ORG)).toMatchObject({
      status: "trialing",
      trial_end: "2026-11-04T00:00:00.000Z",
      price_lookup_key: keyOf(TY),
    });
  });

  it("reads Stripe, not only the row: a row behind Stripe is checked again", async () => {
    // The row still says Individual monthly; Stripe already has Team annual.
    const { deps, stripe } = setup({
      current: TY,
      stored: { price_lookup_key: keyOf(IM) },
    });
    expect(await changePlan(FOUNDER, TM, deps)).toEqual({ ok: false, reason: "to_monthly" });
    expect(stripe.subscriptions.retrieve).toHaveBeenCalledWith(SUB, {
      expand: ["items.data.price"],
    });
    expect(stripe.subscriptions.update).not.toHaveBeenCalled();
  });

  it("changes nothing when Stripe holds the change pending an unpaid invoice", async () => {
    const { deps, db } = setup({ pendingUpdate: true });
    expect(await changePlan(FOUNDER, TY, deps)).toEqual({
      ok: false,
      reason: "payment_pending",
    });
    expect(db.writes).toEqual([]);
  });

  it("answers failed, logging the type and no message, when Stripe refuses", async () => {
    const { deps, log } = setup({ updateFails: true });
    expect(await changePlan(FOUNDER, TY, deps)).toEqual({ ok: false, reason: "failed" });
    expect(log).toHaveBeenCalledWith(
      "plan change failed while updating the subscription",
      expect.objectContaining({ org: ORG, error: "StripeCardError" }),
    );
    expect(JSON.stringify(log.mock.calls)).not.toContain(CUSTOMER);
  });

  it("answers failed when no active price has the lookup key", async () => {
    const { deps, stripe } = setup({ prices: false });
    expect(await changePlan(FOUNDER, TY, deps)).toEqual({ ok: false, reason: "failed" });
    expect(stripe.subscriptions.update).not.toHaveBeenCalled();
  });

  it("answers failed for a subscription of another customer, or with more than one item", async () => {
    for (const stripeOverrides of [
      { customer: "cus_SomeoneElse" },
      {
        items: {
          object: "list",
          data: [subscription().items.data[0], subscription().items.data[0]],
        },
      } as unknown as Partial<Stripe.Subscription>,
    ]) {
      const { deps, stripe } = setup({ stripeOverrides });
      expect(await changePlan(FOUNDER, TY, deps)).toEqual({ ok: false, reason: "failed" });
      expect(stripe.subscriptions.update).not.toHaveBeenCalled();
    }
  });

  it("still succeeds when the sync after the change fails: the webhook follows", async () => {
    const { deps, stripe, log } = setup();
    stripe.customers.retrieve.mockRejectedValueOnce(new Error("down"));
    expect(await changePlan(FOUNDER, TY, deps)).toEqual({ ok: true, choice: TY });
    expect(log).toHaveBeenCalledWith(
      "plan changed, but the workspace could not be synced",
      expect.objectContaining({ org: ORG }),
    );
  });
});

describe("changePlan: refusals make no Stripe call", () => {
  it.each([
    ["the same plan", { current: TY }, TY, "same_plan"],
    ["a smaller plan", { current: TM }, IM, "smaller_plan"],
    ["annual to monthly", { current: IY }, IM, "to_monthly"],
    ["a failed payment", { status: "past_due" as const }, TM, "payment_failed"],
    ["a cancelled subscription", { stored: { cancel_at_period_end: true } }, TM, "not_renewing"],
    [
      "a semester price",
      { stored: { price_lookup_key: "learn_team_semester_v1" } },
      TY,
      "unknown_price",
    ],
    ["no subscription", { stored: { status: "canceled" as const } }, TM, "no_subscription"],
    ["no subscription id", { stored: { stripe_subscription_id: null } }, TM, "no_subscription"],
    ["no billing row", { stored: null }, TM, "no_subscription"],
  ] as const)("refuses %s", async (_name, options, target, reason) => {
    const { deps, stripe } = setup(options);
    expect(await changePlan(FOUNDER, target, deps)).toEqual({ ok: false, reason });
    expect(stripe.subscriptions.retrieve).not.toHaveBeenCalled();
    expect(stripe.subscriptions.update).not.toHaveBeenCalled();
    expect(stripe.prices.list).not.toHaveBeenCalled();
  });

  it("refuses a teacher who did not start the workspace", async () => {
    const { deps, stripe, db } = setup();
    expect(await changePlan(COLLEAGUE, TY, deps)).toEqual({ ok: false, reason: "not_founder" });
    expect(stripe.subscriptions.update).not.toHaveBeenCalled();
    expect(db.writes).toEqual([]);
  });

  it("refuses when the founder cannot be read", async () => {
    const { deps, stripe } = setup({ founder: null });
    expect(await changePlan(FOUNDER, TY, deps)).toEqual({ ok: false, reason: "not_founder" });
    expect(stripe.subscriptions.update).not.toHaveBeenCalled();
  });

  it("refuses once the press budget is spent, before the founder is read", async () => {
    const { deps, stripe } = setup({ allow: "rate_limited" });
    const founderId = vi.spyOn(deps, "founderId");
    expect(await changePlan(FOUNDER, TY, deps)).toEqual({ ok: false, reason: "rate_limited" });
    expect(founderId).not.toHaveBeenCalled();
    expect(stripe.subscriptions.update).not.toHaveBeenCalled();
  });

  it("fails closed when the rate limiter cannot answer", async () => {
    const { deps } = setup({ allow: "unavailable" });
    expect(await changePlan(FOUNDER, TY, deps)).toEqual({ ok: false, reason: "failed" });
  });

  it("says billing is not available without Stripe set up, counting no press", async () => {
    const { deps, allow } = setup({ config: null });
    expect(await changePlan(FOUNDER, TY, deps)).toEqual({ ok: false, reason: "not_configured" });
    expect(allow).not.toHaveBeenCalled();
  });

  it("answers failed when the row cannot be read", async () => {
    const { deps, db, stripe } = setup();
    db.store.findByOrg = async () => {
      throw new Error("db down");
    };
    expect(await changePlan(FOUNDER, TY, deps)).toEqual({ ok: false, reason: "failed" });
    expect(stripe.subscriptions.update).not.toHaveBeenCalled();
  });
});

describe("currentSubscriptionChoice", () => {
  it("reads the stored row's plan and cadence", async () => {
    const { deps } = setup({ current: TY });
    expect(await currentSubscriptionChoice(ORG, deps)).toEqual(TY);
  });

  it("is null for no row, a semester price, no Stripe, or a row that cannot be read", async () => {
    expect(await currentSubscriptionChoice(ORG, setup({ stored: null }).deps)).toBeNull();
    const semester = setup({ stored: { price_lookup_key: "learn_team_semester_v1" } });
    expect(await currentSubscriptionChoice(ORG, semester.deps)).toBeNull();
    expect(await currentSubscriptionChoice(ORG, setup({ config: null }).deps)).toBeNull();
    const broken = setup();
    broken.db.store.findByOrg = async () => {
      throw new Error("db down");
    };
    expect(await currentSubscriptionChoice(ORG, broken.deps)).toBeNull();
    expect(broken.log).toHaveBeenCalledTimes(1);
  });
});
