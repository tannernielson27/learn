import type Stripe from "stripe";
import { describe, expect, it, vi } from "vitest";
import {
  BILLING_CONFIRMED_QUERY,
  checkoutParams,
  confirmCheckoutReturn,
  customerIdempotencyKey,
  openPortal,
  startCheckout,
  startSemesterCheckout,
  trialOnOffer,
  type BillingCaller,
  type BillingDeps,
  type SemesterDeps,
  type StripeBilling,
} from "./checkout";
import type { OfferCodeCheck } from "@/lib/supabase/offerCodes";
import type { OfferCodeAttempt } from "./offerCodeLimit";
import type { CheckoutChoice } from "./plans";
import type { BillingAllowance } from "./sessionLimit";
import { PRICE_LOOKUP_KEYS, type StripeConfig } from "./stripeConfig";
import type { WorkspaceBillingRow } from "./sync";
import {
  CUSTOMER,
  ORG,
  OTHER_ORG,
  PROFILE,
  customer,
  fakeStore,
  fakeStripe,
  subscription,
} from "./testing/fakes";

/**
 * The Billing section's three Server Functions, below Next: Stripe and the database are fakes,
 * the sync is the real one. What is pinned is what a press can and cannot do: only the person who
 * started the workspace gets a Checkout or a portal, a trial is asked for only when
 * `may_start_trial` allows one, a workspace already subscribed is sent to Manage billing, one
 * customer is made per workspace with the metadata the sync reads, and a return for another
 * workspace's Checkout does nothing.
 */

const COLLEAGUE = "9e1d2c3b-4a5f-4e6d-8c7b-0a1b2c3d4e5f";
const ORIGIN = "https://learnursing.app";
const CONFIG: StripeConfig = {
  secretKey: "sk_test_fake",
  webhookSecret: "whsec_fake",
  livemode: false,
};
const FOUNDER: BillingCaller = { userId: PROFILE, email: "founder@school.test", orgId: ORG };
const TEAM_MONTH: CheckoutChoice = { plan: "team", cadence: "month" };

function row(overrides: Partial<WorkspaceBillingRow> = {}): WorkspaceBillingRow {
  return {
    org_id: ORG,
    stripe_customer_id: CUSTOMER,
    stripe_subscription_id: null,
    status: null,
    price_lookup_key: null,
    current_period_end: null,
    trial_end: null,
    cancel_at_period_end: false,
    billing_email: "founder@school.test",
    livemode: false,
    ...overrides,
  };
}

function setup(
  options: {
    rows?: WorkspaceBillingRow[];
    subscriptions?: Stripe.Subscription[];
    founder?: string | null;
    allow?: BillingAllowance;
    config?: StripeConfig | null;
    prices?: { id: string }[];
    session?: Partial<Stripe.Checkout.Session>;
    open?: string[];
    teachers?: number | null;
  } = {},
) {
  const state = {
    customer: customer() as Stripe.Customer | Stripe.DeletedCustomer,
    subscriptions: options.subscriptions ?? [],
  };
  const reader = fakeStripe(state);
  const db = fakeStore(options.rows ?? []);
  const created: { params: Stripe.CustomerCreateParams; key?: string }[] = [];
  const byKey = new Map<string, Stripe.Customer>();
  const checkouts: Stripe.Checkout.SessionCreateParams[] = [];
  const portals: Stripe.BillingPortal.SessionCreateParams[] = [];
  const retrieved: string[] = [];
  /** Checkout Sessions Stripe still holds open for the customer, oldest first. */
  const open: string[] = [...(options.open ?? [])];
  const expired: string[] = [];

  const stripe: StripeBilling = {
    ...reader.reader,
    customers: {
      ...reader.reader.customers,
      create: vi.fn(async (params: Stripe.CustomerCreateParams, opts?: Stripe.RequestOptions) => {
        created.push({ params, key: opts?.idempotencyKey });
        const key = opts?.idempotencyKey ?? `none-${created.length}`;
        // Stripe answers a repeated idempotency key with the first answer.
        const made =
          byKey.get(key) ??
          customer({
            id: created.length === 1 ? CUSTOMER : `cus_Extra${created.length}`,
            email: params.email ?? null,
            metadata: params.metadata as Stripe.Metadata,
          });
        byKey.set(key, made);
        state.customer = made;
        return made;
      }),
    },
    prices: {
      list: vi.fn(async () => ({
        data: (options.prices ?? [{ id: "price_Test01" }]) as Stripe.Price[],
      })),
    },
    checkout: {
      sessions: {
        create: vi.fn(async (params: Stripe.Checkout.SessionCreateParams) => {
          checkouts.push(params);
          open.push(`cs_test_${checkouts.length}`);
          return {
            id: "cs_test_1",
            url: "https://checkout.stripe.test/c/pay/cs_test_1",
          } as Stripe.Checkout.Session;
        }),
        list: vi.fn(async (params: Stripe.Checkout.SessionListParams) => ({
          data:
            params.customer === CUSTOMER && params.status === "open"
              ? open.map((id) => ({ id, status: "open" }) as Stripe.Checkout.Session)
              : [],
        })),
        expire: vi.fn(async (id: string) => {
          const at = open.indexOf(id);
          if (at === -1)
            throw Object.assign(new Error("not open"), { type: "StripeInvalidRequestError" });
          open.splice(at, 1);
          expired.push(id);
          return { id, status: "expired" } as Stripe.Checkout.Session;
        }),
        retrieve: vi.fn(async (id: string) => {
          retrieved.push(id);
          return {
            id,
            client_reference_id: ORG,
            customer: CUSTOMER,
            status: "complete",
            ...options.session,
          } as Stripe.Checkout.Session;
        }),
      },
    },
    billingPortal: {
      sessions: {
        create: vi.fn(async (params: Stripe.BillingPortal.SessionCreateParams) => {
          portals.push(params);
          return { url: "https://billing.stripe.test/p/session/1" } as Stripe.BillingPortal.Session;
        }),
      },
    },
  };

  const log = vi.fn();
  const allow = vi.fn(async () => options.allow ?? "ok");
  const teacherCount = vi.fn(async () => (options.teachers === undefined ? 1 : options.teachers));
  const deps: BillingDeps = {
    config: options.config === undefined ? CONFIG : options.config,
    stripe: () => stripe,
    store: () => db.store,
    founderId: async () => (options.founder === undefined ? PROFILE : options.founder),
    allow,
    teacherCount,
    origin: ORIGIN,
    log,
  };
  return {
    deps,
    stripe,
    db,
    state,
    created,
    checkouts,
    portals,
    retrieved,
    open,
    expired,
    log,
    allow,
    teacherCount,
  };
}

describe("startCheckout", () => {
  it("sends the person who started the workspace to Checkout, with a trial on first use", async () => {
    const t = setup();
    expect(await startCheckout(FOUNDER, TEAM_MONTH, t.deps)).toEqual({
      ok: true,
      url: "https://checkout.stripe.test/c/pay/cs_test_1",
    });
    expect(t.checkouts).toEqual([
      {
        mode: "subscription",
        customer: CUSTOMER,
        client_reference_id: ORG,
        line_items: [{ price: "price_Test01", quantity: 1 }],
        payment_method_collection: "always",
        consent_collection: { terms_of_service: "required" },
        subscription_data: {
          metadata: { org_id: ORG },
          trial_period_days: 7,
          trial_settings: { end_behavior: { missing_payment_method: "cancel" } },
        },
        success_url: `${ORIGIN}/author/workspace/billing/return?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${ORIGIN}/author/workspace`,
      },
    ]);
    expect(t.checkouts[0]).not.toHaveProperty("allow_promotion_codes");
    expect(t.stripe.prices.list).toHaveBeenCalledWith({
      lookup_keys: ["learn_monthly_v1"],
      active: true,
      limit: 1,
    });
  });

  it("creates one customer, with the metadata the sync reads, and the row before Checkout", async () => {
    const t = setup();
    await startCheckout(FOUNDER, TEAM_MONTH, t.deps);
    expect(t.created).toEqual([
      {
        params: { email: "founder@school.test", metadata: { org_id: ORG, profile_id: PROFILE } },
        key: customerIdempotencyKey(ORG),
      },
    ]);
    expect(t.db.rows.get(ORG)).toMatchObject({ stripe_customer_id: CUSTOMER, status: null });
  });

  it("reuses the workspace's customer and never creates another", async () => {
    const t = setup({ rows: [row()] });
    await startCheckout(FOUNDER, TEAM_MONTH, t.deps);
    await startCheckout(FOUNDER, TEAM_MONTH, t.deps);
    expect(t.created).toEqual([]);
    expect(t.checkouts.map((params) => params.customer)).toEqual([CUSTOMER, CUSTOMER]);
  });

  it("closes a Checkout page left open in another tab before opening a new one", async () => {
    const t = setup({ rows: [row()], open: ["cs_test_old"] });
    expect((await startCheckout(FOUNDER, TEAM_MONTH, t.deps)).ok).toBe(true);
    expect(t.expired).toEqual(["cs_test_old"]);
    expect(t.stripe.checkout.sessions.list).toHaveBeenCalledWith({
      customer: CUSTOMER,
      status: "open",
      limit: 100,
    });
    await startCheckout(FOUNDER, TEAM_MONTH, t.deps);
    // Only the newest page can still be paid.
    expect(t.expired).toEqual(["cs_test_old", "cs_test_1"]);
    expect(t.open).toEqual(["cs_test_2"]);
  });

  it("opens no new Checkout when an earlier page cannot be closed", async () => {
    const t = setup({ rows: [row()], open: ["cs_test_old"] });
    t.stripe.checkout.sessions.expire = async () => {
      throw Object.assign(new Error("This session is not open"), {
        type: "StripeInvalidRequestError",
      });
    };
    expect(await startCheckout(FOUNDER, TEAM_MONTH, t.deps)).toEqual({
      ok: false,
      reason: "failed",
    });
    expect(t.checkouts).toEqual([]);
    expect(t.log).toHaveBeenCalledWith("checkout failed while closing earlier Checkout pages", {
      org: ORG,
      error: "StripeInvalidRequestError",
      code: undefined,
    });
  });

  it("a double press before the row exists makes one customer (the idempotency key)", async () => {
    const t = setup();
    // The second press does not see the first's row: the row write is held back.
    const upsert = t.db.store.upsert;
    t.db.store.upsert = async () => {};
    await Promise.all([
      startCheckout(FOUNDER, TEAM_MONTH, t.deps),
      startCheckout(FOUNDER, TEAM_MONTH, t.deps),
    ]);
    t.db.store.upsert = upsert;
    expect(new Set(t.created.map((call) => call.key))).toEqual(
      new Set([customerIdempotencyKey(ORG)]),
    );
    expect(new Set(t.checkouts.map((params) => params.customer))).toEqual(new Set([CUSTOMER]));
  });

  it("asks for no trial when this person had one in another workspace", async () => {
    const t = setup();
    t.db.trials.push({ profile: PROFILE, org: OTHER_ORG, subscription: "sub_Old" });
    expect((await startCheckout(FOUNDER, TEAM_MONTH, t.deps)).ok).toBe(true);
    expect(t.checkouts[0]?.subscription_data).toEqual({ metadata: { org_id: ORG } });
  });

  it("asks for no trial when this workspace had one, under anyone", async () => {
    const t = setup();
    t.db.trials.push({ profile: COLLEAGUE, org: ORG, subscription: "sub_Old" });
    expect((await startCheckout(FOUNDER, TEAM_MONTH, t.deps)).ok).toBe(true);
    expect(t.checkouts[0]?.subscription_data).not.toHaveProperty("trial_period_days");
    expect(t.checkouts[0]?.subscription_data).not.toHaveProperty("trial_settings");
  });

  it("refuses a teacher who did not start the workspace, before any Stripe call", async () => {
    for (const founder of [COLLEAGUE, null]) {
      const t = setup({ founder });
      expect(await startCheckout(FOUNDER, TEAM_MONTH, t.deps)).toEqual({
        ok: false,
        reason: "not_founder",
      });
      expect(t.created).toEqual([]);
      expect(t.checkouts).toEqual([]);
      expect(t.stripe.prices.list).not.toHaveBeenCalled();
    }
  });

  it("refuses a workspace already on a subscription, by its row", async () => {
    for (const status of ["trialing", "active", "past_due"] as const) {
      const t = setup({ rows: [row({ status, stripe_subscription_id: "sub_Test01" })] });
      expect(await startCheckout(FOUNDER, TEAM_MONTH, t.deps)).toEqual({
        ok: false,
        reason: "already_subscribed",
      });
      expect(t.checkouts).toEqual([]);
    }
  });

  it("refuses when Stripe has a subscription the row does not show yet", async () => {
    const t = setup({ rows: [row()], subscriptions: [subscription({ status: "active" })] });
    expect(await startCheckout(FOUNDER, TEAM_MONTH, t.deps)).toEqual({
      ok: false,
      reason: "already_subscribed",
    });
    expect(t.checkouts).toEqual([]);
  });

  it("lets a workspace whose subscription ended subscribe again, without a trial", async () => {
    const t = setup({
      rows: [row({ status: "canceled" })],
      subscriptions: [subscription({ status: "canceled" })],
    });
    t.db.trials.push({ profile: PROFILE, org: ORG, subscription: "sub_Test01" });
    expect((await startCheckout(FOUNDER, TEAM_MONTH, t.deps)).ok).toBe(true);
    expect(t.checkouts[0]?.subscription_data).toEqual({ metadata: { org_id: ORG } });
  });

  it("opens nothing without Stripe set up, or over the rate limit", async () => {
    const off = setup({ config: null });
    expect(await startCheckout(FOUNDER, TEAM_MONTH, off.deps)).toEqual({
      ok: false,
      reason: "not_configured",
    });
    expect(off.allow).not.toHaveBeenCalled();

    const limited = setup({ allow: "rate_limited" });
    expect(await startCheckout(FOUNDER, TEAM_MONTH, limited.deps)).toEqual({
      ok: false,
      reason: "rate_limited",
    });
    const down = setup({ allow: "unavailable" });
    expect(await startCheckout(FOUNDER, TEAM_MONTH, down.deps)).toEqual({
      ok: false,
      reason: "failed",
    });
    expect([...limited.checkouts, ...down.checkouts]).toEqual([]);
  });

  it.each([
    ["individual", "month", "learn_individual_monthly_v1"],
    ["individual", "year", "learn_individual_annual_v1"],
    ["team", "month", "learn_monthly_v1"],
    ["team", "year", "learn_team_annual_v1"],
  ] as const)(
    "opens %s paid each %s at the price %s, with a trial when one is allowed",
    async (plan, cadence, lookupKey) => {
      const t = setup({ teachers: 1 });
      expect(await startCheckout(FOUNDER, { plan, cadence }, t.deps)).toMatchObject({ ok: true });
      expect(t.stripe.prices.list).toHaveBeenCalledWith({
        lookup_keys: [lookupKey],
        active: true,
        limit: 1,
      });
      expect(PRICE_LOOKUP_KEYS[plan][cadence]).toBe(lookupKey);
      expect(t.checkouts[0]?.subscription_data).toEqual({
        metadata: { org_id: ORG },
        trial_period_days: 7,
        trial_settings: { end_behavior: { missing_payment_method: "cancel" } },
      });
    },
  );

  it.each([
    ["individual", "month"],
    ["individual", "year"],
    ["team", "month"],
    ["team", "year"],
  ] as const)("opens %s paid each %s without a trial once one was had", async (plan, cadence) => {
    const t = setup({ rows: [row()] });
    t.db.trials.push({ profile: PROFILE, org: OTHER_ORG, subscription: "sub_Old" });
    expect(await startCheckout(FOUNDER, { plan, cadence }, t.deps)).toMatchObject({ ok: true });
    expect(t.checkouts[0]?.subscription_data).toEqual({ metadata: { org_id: ORG } });
    expect(t.checkouts[0]?.line_items).toEqual([{ price: "price_Test01", quantity: 1 }]);
  });

  it("takes the price from the lookup-key map, never from the environment", async () => {
    const t = setup();
    vi.stubEnv("STRIPE_PRICE_LOOKUP_KEY", "learn_team_annual_v1");
    try {
      expect(await startCheckout(FOUNDER, TEAM_MONTH, t.deps)).toMatchObject({ ok: true });
    } finally {
      vi.unstubAllEnvs();
    }
    expect(t.stripe.prices.list).toHaveBeenCalledTimes(1);
    expect(t.stripe.prices.list).toHaveBeenCalledWith({
      lookup_keys: ["learn_monthly_v1"],
      active: true,
      limit: 1,
    });
  });

  it("refuses the Individual plan for a workspace with 2 teachers and invitations, before Stripe", async () => {
    const t = setup({ teachers: 2 });
    expect(await startCheckout(FOUNDER, { plan: "individual", cadence: "year" }, t.deps)).toEqual({
      ok: false,
      reason: "over_cap",
      plan: "individual",
      teachers: 2,
    });
    expect(t.created).toEqual([]);
    expect(t.stripe.prices.list).not.toHaveBeenCalled();
    expect(t.stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });

  it("refuses the Team plan for 6, and allows it for exactly 5", async () => {
    const over = setup({ teachers: 6 });
    expect(await startCheckout(FOUNDER, { plan: "team", cadence: "month" }, over.deps)).toEqual({
      ok: false,
      reason: "over_cap",
      plan: "team",
      teachers: 6,
    });
    expect(over.stripe.prices.list).not.toHaveBeenCalled();
    expect(over.stripe.checkout.sessions.create).not.toHaveBeenCalled();

    const full = setup({ teachers: 5 });
    expect((await startCheckout(FOUNDER, TEAM_MONTH, full.deps)).ok).toBe(true);
    const one = setup({ teachers: 1 });
    expect(
      (await startCheckout(FOUNDER, { plan: "individual", cadence: "month" }, one.deps)).ok,
    ).toBe(true);
  });

  it("opens nothing when the teachers cannot be counted", async () => {
    const t = setup({ teachers: null });
    expect(await startCheckout(FOUNDER, TEAM_MONTH, t.deps)).toEqual({
      ok: false,
      reason: "failed",
    });
    expect(t.stripe.prices.list).not.toHaveBeenCalled();
    expect(t.checkouts).toEqual([]);
  });

  it("counts the teachers only for the person who started the workspace", async () => {
    const t = setup({ founder: COLLEAGUE });
    expect(await startCheckout(FOUNDER, TEAM_MONTH, t.deps)).toEqual({
      ok: false,
      reason: "not_founder",
    });
    expect(t.teacherCount).not.toHaveBeenCalled();
  });

  it("fails plainly when no price has the lookup key", async () => {
    const t = setup({ prices: [] });
    expect(await startCheckout(FOUNDER, TEAM_MONTH, t.deps)).toEqual({
      ok: false,
      reason: "failed",
    });
    expect(t.log).toHaveBeenCalledWith("checkout refused: no active price has the lookup key", {
      lookupKey: "learn_monthly_v1",
    });
  });

  it("refuses a customer that belongs to another workspace", async () => {
    const t = setup({ rows: [row()] });
    t.state.customer = customer({ metadata: { org_id: OTHER_ORG, profile_id: PROFILE } });
    expect(await startCheckout(FOUNDER, TEAM_MONTH, t.deps)).toEqual({
      ok: false,
      reason: "failed",
    });
    expect(t.checkouts).toEqual([]);
  });

  it("logs the failing step and the error's type, never its message or a Stripe id", async () => {
    const t = setup({ rows: [row()] });
    t.stripe.checkout.sessions.create = async () => {
      throw Object.assign(new Error(`No such customer: '${CUSTOMER}'`), {
        type: "StripeInvalidRequestError",
        code: "resource_missing",
      });
    };
    expect(await startCheckout(FOUNDER, TEAM_MONTH, t.deps)).toEqual({
      ok: false,
      reason: "failed",
    });
    expect(t.log).toHaveBeenCalledWith("checkout failed while creating the Checkout Session", {
      org: ORG,
      error: "StripeInvalidRequestError",
      code: "resource_missing",
    });
    expect(JSON.stringify(t.log.mock.calls)).not.toContain(CUSTOMER);
  });

  it("fails plainly when Checkout gives back no URL", async () => {
    const t = setup({ rows: [row()] });
    t.stripe.checkout.sessions.create = async () =>
      ({ id: "cs_test_2", url: null }) as Stripe.Checkout.Session;
    expect(await startCheckout(FOUNDER, TEAM_MONTH, t.deps)).toEqual({
      ok: false,
      reason: "failed",
    });
  });

  it("leaves out the email when the account has none", async () => {
    const t = setup();
    await startCheckout({ ...FOUNDER, email: "" }, TEAM_MONTH, t.deps);
    expect(t.created[0]?.params).toEqual({ metadata: { org_id: ORG, profile_id: PROFILE } });
  });
});

describe("checkoutParams", () => {
  it("carries the trial only when asked", () => {
    const base = { customerId: CUSTOMER, orgId: ORG, priceId: "price_1", origin: ORIGIN };
    expect(checkoutParams({ ...base, trial: true }).subscription_data?.trial_period_days).toBe(7);
    expect(checkoutParams({ ...base, trial: false }).subscription_data).toEqual({
      metadata: { org_id: ORG },
    });
  });
});

describe("openPortal", () => {
  it("opens the portal on the workspace's customer, back to the workspace page", async () => {
    const t = setup({ rows: [row({ status: "active" })] });
    expect(await openPortal(FOUNDER, t.deps)).toEqual({
      ok: true,
      url: "https://billing.stripe.test/p/session/1",
    });
    expect(t.portals).toEqual([{ customer: CUSTOMER, return_url: `${ORIGIN}/author/workspace` }]);
  });

  it("refuses a teacher who did not start the workspace", async () => {
    const t = setup({ rows: [row({ status: "active" })] });
    expect(await openPortal({ ...FOUNDER, userId: COLLEAGUE }, t.deps)).toEqual({
      ok: false,
      reason: "not_founder",
    });
    expect(t.portals).toEqual([]);
  });

  it("refuses a workspace with no customer, and without Stripe set up", async () => {
    expect(await openPortal(FOUNDER, setup().deps)).toEqual({ ok: false, reason: "no_customer" });
    expect(await openPortal(FOUNDER, setup({ config: null }).deps)).toEqual({
      ok: false,
      reason: "not_configured",
    });
  });

  it("counts against the rate limit and fails plainly when Stripe does", async () => {
    expect(await openPortal(FOUNDER, setup({ allow: "rate_limited" }).deps)).toEqual({
      ok: false,
      reason: "rate_limited",
    });
    const t = setup({ rows: [row()] });
    t.stripe.billingPortal.sessions.create = async () => {
      throw new Error("down");
    };
    expect(await openPortal(FOUNDER, t.deps)).toEqual({ ok: false, reason: "failed" });
    expect(t.log).toHaveBeenCalledWith("portal failed", {
      org: ORG,
      error: "Error",
      code: undefined,
    });
  });
});

describe("confirmCheckoutReturn", () => {
  it("syncs the workspace from a finished Checkout of its own", async () => {
    const t = setup({ subscriptions: [subscription()] });
    expect(await confirmCheckoutReturn("cs_test_abc123", { orgId: ORG }, t.deps)).toBe("confirmed");
    expect(t.retrieved).toEqual(["cs_test_abc123"]);
    expect(t.db.rows.get(ORG)).toMatchObject({ status: "trialing", stripe_customer_id: CUSTOMER });
  });

  it("does nothing for another workspace's Checkout", async () => {
    const t = setup({ subscriptions: [subscription()] });
    expect(await confirmCheckoutReturn("cs_test_abc123", { orgId: OTHER_ORG }, t.deps)).toBe(
      "ignored",
    );
    expect(t.db.writes).toEqual([]);
  });

  it("does nothing for a malformed id, without asking Stripe", async () => {
    const t = setup();
    for (const id of ["", "{CHECKOUT_SESSION_ID}", "cs_test_../../x", "sub_123"]) {
      expect(await confirmCheckoutReturn(id, { orgId: ORG }, t.deps)).toBe("ignored");
    }
    expect(t.retrieved).toEqual([]);
  });

  it("does nothing for an unfinished or unknown session, or without Stripe", async () => {
    const open = setup({ session: { status: "open" } });
    expect(await confirmCheckoutReturn("cs_test_1", { orgId: ORG }, open.deps)).toBe("ignored");
    const unknown = setup();
    unknown.stripe.checkout.sessions.retrieve = async () => {
      throw Object.assign(new Error("No such checkout.session"), {
        type: "StripeInvalidRequestError",
      });
    };
    expect(await confirmCheckoutReturn("cs_test_1", { orgId: ORG }, unknown.deps)).toBe("ignored");
    expect(
      await confirmCheckoutReturn("cs_test_1", { orgId: ORG }, setup({ config: null }).deps),
    ).toBe("ignored");
    expect(unknown.db.writes).toEqual([]);
  });

  it("does nothing when the session's customer belongs to another workspace", async () => {
    const t = setup();
    t.state.customer = customer({ metadata: { org_id: OTHER_ORG, profile_id: PROFILE } });
    expect(await confirmCheckoutReturn("cs_test_1", { orgId: ORG }, t.deps)).toBe("ignored");
  });

  it("names the query the workspace page thanks the teacher for", () => {
    expect(BILLING_CONFIRMED_QUERY).toBe("billing=started");
  });
});

describe("trialOnOffer", () => {
  it("is may_start_trial's answer, and false without Stripe or an answer", async () => {
    expect(await trialOnOffer(FOUNDER, setup().deps)).toBe(true);
    const used = setup();
    used.db.trials.push({ profile: PROFILE, org: OTHER_ORG, subscription: "sub_Old" });
    expect(await trialOnOffer(FOUNDER, used.deps)).toBe(false);
    expect(await trialOnOffer(FOUNDER, setup({ config: null }).deps)).toBe(false);
    const down = setup();
    down.db.store.mayStartTrial = async () => {
      throw new Error("may_start_trial failed");
    };
    expect(await trialOnOffer(FOUNDER, down.deps)).toBe(false);
    expect(down.log).toHaveBeenCalled();
  });
});

const CODE_ID = "6f1c1b34-2d0e-4c8a-9d55-0b6c2b0f8e11";
const CODE = "SEM-7K3M-9QRT-2VWX";

function semesterSetup(
  options: Parameters<typeof setup>[0] & {
    attempt?: OfferCodeAttempt;
    check?: OfferCodeCheck | Error;
  } = {},
) {
  const t = setup(options);
  const allowCode = vi.fn(async () => options.attempt ?? { ok: true as const });
  const checkCode = vi.fn(async (): Promise<OfferCodeCheck> => {
    const check = options.check ?? { status: "ok", codeId: CODE_ID, offer: "team_semester" };
    if (check instanceof Error) throw check;
    return check;
  });
  const deps: SemesterDeps = { ...t.deps, allowCode, checkCode };
  return { ...t, deps, allowCode, checkCode };
}

describe("startSemesterCheckout", () => {
  it("opens a one-time Checkout for the code's semester price, with no trial", async () => {
    const t = semesterSetup();
    expect(await startSemesterCheckout(FOUNDER, CODE, t.deps)).toEqual({
      ok: true,
      url: "https://checkout.stripe.test/c/pay/cs_test_1",
    });
    expect(t.checkCode).toHaveBeenCalledWith(PROFILE, CODE);
    expect(t.stripe.prices.list).toHaveBeenCalledWith({
      lookup_keys: ["learn_team_semester_v1"],
      active: true,
      limit: 1,
    });
    expect(t.checkouts).toHaveLength(1);
    const params = t.checkouts[0]!;
    expect(params).toMatchObject({
      mode: "payment",
      customer: CUSTOMER,
      client_reference_id: ORG,
      line_items: [{ price: "price_Test01", quantity: 1 }],
      metadata: { org_id: ORG, offer_code_id: CODE_ID },
      success_url: `${ORIGIN}/author/workspace/billing/return?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${ORIGIN}/author/workspace`,
    });
    expect(params).not.toHaveProperty("subscription_data");
    expect(params).not.toHaveProperty("allow_promotion_codes");
    expect(JSON.stringify(params)).not.toContain("trial");
    expect(JSON.stringify(params)).not.toContain(CODE);
  });

  it("asks for the Individual price for an Individual code", async () => {
    const t = semesterSetup({
      check: { status: "ok", codeId: CODE_ID, offer: "individual_semester" },
    });
    await startSemesterCheckout(FOUNDER, CODE, t.deps);
    expect(t.stripe.prices.list).toHaveBeenCalledWith(
      expect.objectContaining({ lookup_keys: ["learn_individual_semester_v1"] }),
    );
  });

  it("makes the workspace's customer when it has none, and reuses it when it has one", async () => {
    const fresh = semesterSetup();
    await startSemesterCheckout(FOUNDER, CODE, fresh.deps);
    expect(fresh.created).toEqual([
      {
        params: { email: "founder@school.test", metadata: { org_id: ORG, profile_id: PROFILE } },
        key: customerIdempotencyKey(ORG),
      },
    ]);
    const known = semesterSetup({ rows: [row()] });
    await startSemesterCheckout(FOUNDER, CODE, known.deps);
    expect(known.created).toEqual([]);
    expect(known.checkouts[0]?.customer).toBe(CUSTOMER);
  });

  it("closes earlier Checkout pages first", async () => {
    const t = semesterSetup({ rows: [row()], open: ["cs_test_old"] });
    await startSemesterCheckout(FOUNDER, CODE, t.deps);
    expect(t.expired).toEqual(["cs_test_old"]);
  });

  it("counts the network first: a spent budget checks no code and asks Stripe nothing", async () => {
    const t = semesterSetup({ attempt: { ok: false, reason: "rate_limited" } });
    expect(await startSemesterCheckout(FOUNDER, CODE, t.deps)).toEqual({
      ok: false,
      reason: "rate_limited",
    });
    expect(t.checkCode).not.toHaveBeenCalled();
    expect(t.checkouts).toEqual([]);
    const down = semesterSetup({ attempt: { ok: false, reason: "unavailable" } });
    expect(await startSemesterCheckout(FOUNDER, CODE, down.deps)).toEqual({
      ok: false,
      reason: "failed",
    });
  });

  it("gives one refusal for every code the database refuses, and for no code at all", async () => {
    const refused = semesterSetup({ check: { status: "refused" } });
    expect(await startSemesterCheckout(FOUNDER, CODE, refused.deps)).toEqual({
      ok: false,
      reason: "code_refused",
    });
    expect(refused.checkouts).toEqual([]);
    expect(refused.allow).not.toHaveBeenCalled();

    const blank = semesterSetup();
    expect(await startSemesterCheckout(FOUNDER, null, blank.deps)).toEqual({
      ok: false,
      reason: "code_refused",
    });
    expect(blank.checkCode).not.toHaveBeenCalled();
  });

  it("refuses a workspace whose subscription Stripe shows, with the same sentence", async () => {
    const t = semesterSetup({ rows: [row({ status: "active" })] });
    expect(await startSemesterCheckout(FOUNDER, CODE, t.deps)).toEqual({
      ok: false,
      reason: "code_refused",
    });
    expect(t.checkouts).toEqual([]);
  });

  it("fails without asking Stripe when the database or the teacher's budget cannot answer", async () => {
    for (const t of [
      semesterSetup({ check: { status: "unavailable" } }),
      semesterSetup({ check: new Error("network") }),
      semesterSetup({ allow: "unavailable" }),
    ]) {
      expect(await startSemesterCheckout(FOUNDER, CODE, t.deps)).toEqual({
        ok: false,
        reason: "failed",
      });
      expect(t.checkouts).toEqual([]);
    }
    const limited = semesterSetup({ allow: "rate_limited" });
    expect(await startSemesterCheckout(FOUNDER, CODE, limited.deps)).toEqual({
      ok: false,
      reason: "rate_limited",
    });
  });

  it("does nothing without Stripe set up", async () => {
    const t = semesterSetup({ config: null });
    expect(await startSemesterCheckout(FOUNDER, CODE, t.deps)).toEqual({
      ok: false,
      reason: "not_configured",
    });
    expect(t.checkCode).not.toHaveBeenCalled();
  });

  it("fails, logging the step and no code, when Stripe has no price or errs", async () => {
    const noPrice = semesterSetup({ prices: [] });
    expect(await startSemesterCheckout(FOUNDER, CODE, noPrice.deps)).toEqual({
      ok: false,
      reason: "failed",
    });
    const broken = semesterSetup();
    broken.stripe.checkout.sessions.create = vi.fn(async () => {
      throw Object.assign(new Error("boom"), { type: "StripeAPIError", code: "api_error" });
    });
    expect(await startSemesterCheckout(FOUNDER, CODE, broken.deps)).toEqual({
      ok: false,
      reason: "failed",
    });
    expect(broken.log).toHaveBeenCalledWith(
      "semester checkout failed while creating the Checkout Session",
      { org: ORG, error: "StripeAPIError", code: "api_error" },
    );
    expect(JSON.stringify(broken.log.mock.calls)).not.toContain(CODE);

    const noUrl = semesterSetup();
    noUrl.stripe.checkout.sessions.create = vi.fn(
      async () => ({ id: "cs_test_1", url: null }) as unknown as Stripe.Checkout.Session,
    );
    expect(await startSemesterCheckout(FOUNDER, CODE, noUrl.deps)).toEqual({
      ok: false,
      reason: "failed",
    });
  });

  it("fails for a customer that belongs to another workspace", async () => {
    const t = semesterSetup({ rows: [row()] });
    t.state.customer = customer({ metadata: { org_id: OTHER_ORG, profile_id: PROFILE } });
    expect(await startSemesterCheckout(FOUNDER, CODE, t.deps)).toEqual({
      ok: false,
      reason: "failed",
    });
  });
});

describe("confirmCheckoutReturn for a semester pass", () => {
  const paid = {
    mode: "payment",
    payment_status: "paid",
    metadata: { org_id: ORG, offer_code_id: CODE_ID },
  } as Partial<Stripe.Checkout.Session>;

  it("grants the pass at once, as the webhook will, so the page shows it", async () => {
    const t = setup({ session: paid });
    const grantSemester = vi.fn(async () => "granted" as const);
    expect(
      await confirmCheckoutReturn("cs_test_abc123", { orgId: ORG }, { ...t.deps, grantSemester }),
    ).toBe("confirmed");
    expect(grantSemester).toHaveBeenCalledWith({
      orgId: ORG,
      codeId: CODE_ID,
      sessionId: "cs_test_abc123",
    });
  });

  it("grants nothing for a subscription, an unpaid session or another workspace's", async () => {
    for (const session of [
      {},
      { ...paid, payment_status: "unpaid" as const },
      { ...paid, client_reference_id: OTHER_ORG },
    ]) {
      const t = setup({ session });
      const grantSemester = vi.fn(async () => "granted" as const);
      await confirmCheckoutReturn("cs_test_abc123", { orgId: ORG }, { ...t.deps, grantSemester });
      expect(grantSemester).not.toHaveBeenCalled();
    }
  });

  it("is ignored when the grant fails; the webhook grants it later", async () => {
    const t = setup({ session: paid });
    const grantSemester = vi.fn(async () => {
      throw new Error("grant_semester failed (08006)");
    });
    expect(
      await confirmCheckoutReturn("cs_test_abc123", { orgId: ORG }, { ...t.deps, grantSemester }),
    ).toBe("ignored");
  });
});
