import type Stripe from "stripe";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BillingActionState } from "@/components/workspace/BillingSection";
import {
  BILLING_REFUSAL_MESSAGES,
  overCapMessage,
  PLAN_CHANGE_MESSAGES,
} from "@/lib/billing/billingCopy";
import { CUSTOMER, customer, fakeStore, subscription } from "@/lib/billing/testing/fakes";
import type { MemoryRateLimitStore } from "@/lib/rateLimit/testing/memoryStore";

/**
 * The Billing section's Server Functions and the Checkout return page, with the real author check,
 * the real founder read and the real Checkout steps. Faked: the Supabase clients, Stripe, the
 * rate limiter and Next. What is pinned is that the server, not the button, decides: a teacher
 * who did not start the workspace gets a sentence and Stripe is never called, and a return for
 * another workspace's Checkout changes nothing.
 */

vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));
const revalidatePath = vi.fn();
vi.mock("next/cache", () => ({ revalidatePath: (path: string) => revalidatePath(path) }));
let requestHeaders = new Headers({ host: "learn.example", "x-forwarded-proto": "https" });
vi.mock("next/headers", () => ({ headers: async () => requestHeaders }));

const USER = "00000000-0000-4000-8000-0000000000a1";
const COLLEAGUE = "00000000-0000-4000-8000-0000000000b2";
const ORG = "0b9f3c1e-7a52-4d0c-9a51-2f6c1d8e4b10";
const OTHER_ORG = "5d7e2a90-1c3b-4f8e-b6a2-9e0d4c7f1a23";
const CODE_ID = "6f1c1b34-2d0e-4c8a-9d55-0b6c2b0f8e11";

type Reply = { data?: unknown; error?: { code?: string } | null };

let claims: Record<string, unknown> | null;
let founderId: string | null;
/** Teachers in the workspace, as `org_members()` lists them, and pending invitations. */
let teachers: number;
let pendingInvites: number;

function builderFor(table: string) {
  const builder: Record<string, unknown> = {};
  for (const step of ["select", "eq", "is", "gt", "order", "limit"]) builder[step] = () => builder;
  builder.then = (resolve: (value: Reply & { count?: number }) => unknown) =>
    resolve(table === "org_invites" ? { count: pendingInvites, error: null } : { data: null });
  builder.maybeSingle = async (): Promise<Reply> =>
    table === "profiles"
      ? { data: { org_id: ORG, role: "instructor" }, error: null }
      : table === "orgs"
        ? { data: { founder_id: founderId }, error: null }
        : { data: null, error: null };
  return builder;
}

const userClient = {
  auth: {
    getClaims: async () => ({ data: claims ? { claims } : null }),
    getUser: async () => ({
      data: { user: claims ? { id: claims.sub, email: claims.email } : null },
      error: null,
    }),
  },
  from: vi.fn((table: string) => builderFor(table)),
  rpc: vi.fn(async (name: string) =>
    name === "org_members"
      ? { data: Array.from({ length: teachers }, (_, i) => ({ profile_id: `p${i}` })), error: null }
      : { data: null, error: { code: "PGRST202" } },
  ),
};
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: async () => userClient }));
/** The service-role client: only `check_offer_code` and `grant_semester` are asked of it here. */
let codeReply: Reply;
const serviceRpc = vi.fn<(name: string, args?: Record<string, unknown>) => Promise<Reply>>(
  async (name) => (name === "check_offer_code" ? codeReply : { data: "granted", error: null }),
);
vi.mock("@/lib/supabase/service", () => ({
  createSupabaseServiceClient: () => ({ rpc: serviceRpc }),
}));
vi.mock("@/lib/rateLimit/postgresStore", async () => {
  const { createMemoryRateLimitStore } = await import("@/lib/rateLimit/testing/memoryStore");
  const store = createMemoryRateLimitStore();
  return { sharedRateLimitStore: () => store };
});
const rateLimitStore = (
  await import("@/lib/rateLimit/postgresStore")
).sharedRateLimitStore() as MemoryRateLimitStore;

let db = fakeStore();
vi.mock("@/lib/billing/billingStore", () => ({ supabaseBillingStore: () => db.store }));
vi.mock("@/lib/billing/sessionLimit", () => ({ takeBillingSession: async () => "ok" }));

const stripeState = {
  customer: customer({ metadata: { org_id: ORG, profile_id: USER } }) as Stripe.Customer,
  subscriptions: [] as Stripe.Subscription[],
  sessionOrg: ORG as string | null,
  session: {} as Record<string, unknown>,
};
const stripe = {
  customers: {
    retrieve: vi.fn(async () => stripeState.customer),
    create: vi.fn(async () => stripeState.customer),
  },
  subscriptions: {
    list: vi.fn(async () => ({ data: stripeState.subscriptions })),
    retrieve: vi.fn(async () => stripeState.subscriptions[0]),
    update: vi.fn(async (_id: string, params: Stripe.SubscriptionUpdateParams) => {
      const lookupKey = String(params.items?.[0]?.price).replace(/^price_/, "");
      stripeState.subscriptions = [subscription({ status: "active", trial_end: null, lookupKey })];
      return stripeState.subscriptions[0];
    }),
  },
  prices: {
    list: vi.fn(async (params?: Stripe.PriceListParams) => ({
      data: [{ id: params?.lookup_keys ? `price_${params.lookup_keys[0]}` : "price_Test01" }],
    })),
  },
  checkout: {
    sessions: {
      create: vi.fn(async () => ({ url: "https://checkout.stripe.test/c/pay/cs_test_1" })),
      list: vi.fn(async () => ({ data: [] })),
      expire: vi.fn(async (id: string) => ({ id, status: "expired" })),
      retrieve: vi.fn(async (id: string) => ({
        id,
        client_reference_id: stripeState.sessionOrg,
        customer: CUSTOMER,
        status: "complete",
        ...stripeState.session,
      })),
    },
  },
  billingPortal: {
    sessions: { create: vi.fn(async () => ({ url: "https://billing.stripe.test/p/1" })) },
  },
};
vi.mock("@/lib/billing/stripe", async (original) => ({
  ...(await original<typeof import("@/lib/billing/stripe")>()),
  createStripeClient: () => stripe,
}));

const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

const { changePlanAction, openPortalAction, redeemOfferCodeAction, startCheckoutAction } =
  await import("./billingActions");
const { default: BillingReturnPage } = await import("./billing/return/page");

const IDLE: BillingActionState = { status: "idle" };

function choice(entries: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(entries)) data.append(key, value);
  return data;
}

const TEAM_YEAR = () => choice({ plan: "team", cadence: "year" });
const checkout = (form: FormData = TEAM_YEAR()) => startCheckoutAction(IDLE, form);

const returnTo = (sessionId?: string) =>
  BillingReturnPage({
    params: Promise.resolve({}),
    searchParams: Promise.resolve(sessionId === undefined ? {} : { session_id: sessionId }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_fake");
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_fake");
  claims = { sub: USER, email: "ada@school.edu" };
  founderId = USER;
  teachers = 1;
  pendingInvites = 0;
  db = fakeStore();
  stripeState.subscriptions = [];
  stripeState.sessionOrg = ORG;
  stripeState.session = {};
  requestHeaders = new Headers({ host: "learn.example", "x-forwarded-proto": "https" });
  codeReply = { data: [{ code_id: CODE_ID, offer: "individual_semester" }], error: null };
});

describe("startCheckoutAction", () => {
  it("sends the person who started the workspace to Stripe's Checkout", async () => {
    await expect(checkout()).rejects.toThrow(
      "redirect:https://checkout.stripe.test/c/pay/cs_test_1",
    );
    expect(stripe.customers.create).toHaveBeenCalledWith(
      { email: "ada@school.edu", metadata: { org_id: ORG, profile_id: USER } },
      { idempotencyKey: `learn-workspace-customer-${ORG}` },
    );
    // The origin is the deployment's, off Vercel the request's: never a hard-coded domain.
    expect(stripe.checkout.sessions.create).toHaveBeenCalledWith(
      expect.objectContaining({
        client_reference_id: ORG,
        cancel_url: "https://learn.example/author/workspace",
      }),
    );
  });

  it.each([
    ["individual", "month", "learn_individual_monthly_v1"],
    ["individual", "year", "learn_individual_annual_v1"],
    ["team", "month", "learn_monthly_v1"],
    ["team", "year", "learn_team_annual_v1"],
  ])("opens %s paid each %s at %s", async (plan, cadence, lookupKey) => {
    await expect(checkout(choice({ plan, cadence }))).rejects.toThrow(/^redirect:https:/);
    expect(stripe.prices.list).toHaveBeenCalledWith({
      lookup_keys: [lookupKey],
      active: true,
      limit: 1,
    });
  });

  it.each([
    [{ plan: "team", cadence: "semester" }],
    [{ plan: "individual", cadence: "semester" }],
    [{ plan: "program", cadence: "year" }],
    [{ plan: "team" }],
    [{}],
  ])("refuses %j before any Stripe call", async (entries) => {
    expect(await checkout(choice(entries as Record<string, string>))).toEqual({
      status: "error",
      error: BILLING_REFUSAL_MESSAGES.invalid_choice,
    });
    expect(stripe.prices.list).not.toHaveBeenCalled();
    expect(stripe.customers.create).not.toHaveBeenCalled();
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });

  it("refuses the Individual plan for 1 teacher and 1 pending invitation, with a way to ask about a Program", async () => {
    pendingInvites = 1;
    expect(await checkout(choice({ plan: "individual", cadence: "year" }))).toEqual({
      status: "error",
      error: overCapMessage("individual", 2),
      contact: true,
    });
    expect(userClient.rpc).toHaveBeenCalledWith("org_members");
    expect(stripe.customers.create).not.toHaveBeenCalled();
    expect(stripe.prices.list).not.toHaveBeenCalled();
  });

  it("refuses the Team plan for 6 teachers and invitations, and allows 5", async () => {
    teachers = 4;
    pendingInvites = 2;
    expect(await checkout(choice({ plan: "team", cadence: "month" }))).toEqual({
      status: "error",
      error: overCapMessage("team", 6),
      contact: true,
    });
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
    pendingInvites = 1;
    await expect(checkout(choice({ plan: "team", cadence: "month" }))).rejects.toThrow(
      /^redirect:https:/,
    );
  });

  it("refuses a colleague on the server, and never calls Stripe", async () => {
    claims = { sub: COLLEAGUE, email: "mary@school.edu" };
    expect(await checkout()).toEqual({
      status: "error",
      error: BILLING_REFUSAL_MESSAGES.not_founder,
    });
    expect(stripe.customers.create).not.toHaveBeenCalled();
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });

  it("refuses a workspace already subscribed and sends them to Manage billing", async () => {
    stripeState.subscriptions = [subscription({ status: "active" })];
    expect(await checkout()).toEqual({
      status: "error",
      error: BILLING_REFUSAL_MESSAGES.already_subscribed,
    });
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });

  it("says billing is not available without Stripe set up", async () => {
    vi.unstubAllEnvs();
    expect(await checkout()).toEqual({
      status: "error",
      error: BILLING_REFUSAL_MESSAGES.not_configured,
    });
  });

  it("sends a signed-out visitor to sign in", async () => {
    claims = null;
    await expect(checkout()).rejects.toThrow(/^redirect:\/sign-in/);
  });
});

describe("changePlanAction (#662)", () => {
  const switchTo = (entries: Record<string, string>) => changePlanAction(IDLE, choice(entries));
  const onIndividualMonthly = () => {
    stripeState.subscriptions = [
      subscription({ status: "active", trial_end: null, lookupKey: "learn_individual_monthly_v1" }),
    ];
    db = fakeStore([
      {
        org_id: ORG,
        stripe_customer_id: CUSTOMER,
        stripe_subscription_id: "sub_Test01",
        status: "active",
        price_lookup_key: "learn_individual_monthly_v1",
        current_period_end: null,
        trial_end: null,
        cancel_at_period_end: false,
        billing_email: null,
        livemode: false,
      },
    ]);
  };

  it("switches the founder's Individual monthly to Team annual, and redraws the page", async () => {
    onIndividualMonthly();
    expect(await switchTo({ plan: "team", cadence: "year" })).toEqual({
      status: "done",
      message: "Your plan is now the Team plan, paid yearly.",
    });
    expect(stripe.subscriptions.update).toHaveBeenCalledWith("sub_Test01", {
      items: [{ id: "si_Test01", price: "price_learn_team_annual_v1" }],
      proration_behavior: "always_invoice",
      payment_behavior: "pending_if_incomplete",
    });
    expect(db.rows.get(ORG)?.price_lookup_key).toBe("learn_team_annual_v1");
    expect(revalidatePath).toHaveBeenCalledWith("/author/workspace");
  });

  it("refuses a smaller plan with the support address, and calls no Stripe write", async () => {
    onIndividualMonthly();
    db.rows.get(ORG)!.price_lookup_key = "learn_monthly_v1";
    expect(await switchTo({ plan: "individual", cadence: "month" })).toEqual({
      status: "error",
      error: PLAN_CHANGE_MESSAGES.smaller_plan,
    });
    expect(stripe.subscriptions.update).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("refuses a colleague on the server", async () => {
    onIndividualMonthly();
    claims = { sub: COLLEAGUE, email: "mary@school.edu" };
    expect(await switchTo({ plan: "team", cadence: "month" })).toEqual({
      status: "error",
      error: BILLING_REFUSAL_MESSAGES.not_founder,
    });
    expect(stripe.subscriptions.retrieve).not.toHaveBeenCalled();
    expect(stripe.subscriptions.update).not.toHaveBeenCalled();
  });

  it.each([[{ plan: "team", cadence: "semester" }], [{ plan: "program", cadence: "year" }], [{}]])(
    "refuses %j before anything is read",
    async (entries) => {
      expect(await switchTo(entries as Record<string, string>)).toEqual({
        status: "error",
        error: BILLING_REFUSAL_MESSAGES.invalid_choice,
      });
      expect(stripe.subscriptions.update).not.toHaveBeenCalled();
    },
  );
});

describe("openPortalAction", () => {
  it("opens the portal for the person who started the workspace", async () => {
    await expect(checkout()).rejects.toThrow(/redirect:/);
    await expect(openPortalAction()).rejects.toThrow("redirect:https://billing.stripe.test/p/1");
    expect(stripe.billingPortal.sessions.create).toHaveBeenCalledWith({
      customer: CUSTOMER,
      return_url: "https://learn.example/author/workspace",
    });
  });

  it("refuses a colleague on the server", async () => {
    await expect(checkout()).rejects.toThrow(/redirect:/);
    claims = { sub: COLLEAGUE, email: "mary@school.edu" };
    expect(await openPortalAction()).toEqual({
      status: "error",
      error: BILLING_REFUSAL_MESSAGES.not_founder,
    });
    expect(stripe.billingPortal.sessions.create).not.toHaveBeenCalled();
  });
});

describe("the Checkout return page", () => {
  it("syncs a finished Checkout of the caller's workspace and thanks them", async () => {
    stripeState.subscriptions = [subscription()];
    await expect(returnTo("cs_test_abc")).rejects.toThrow(
      "redirect:/author/workspace?billing=started",
    );
    expect(db.rows.get(ORG)).toMatchObject({ status: "trialing" });
  });

  it("changes nothing for another workspace's Checkout, or no id", async () => {
    stripeState.sessionOrg = OTHER_ORG;
    await expect(returnTo("cs_test_abc")).rejects.toThrow(/^redirect:\/author\/workspace$/);
    await expect(returnTo()).rejects.toThrow(/^redirect:\/author\/workspace$/);
    expect(db.writes).toEqual([]);
    expect(JSON.stringify(warn.mock.calls)).not.toContain(CUSTOMER);
  });
});

describe("redeemOfferCodeAction (#663)", () => {
  const submitCode = (code: string | null = "SEM-7K3M-9QRT-2VWX") =>
    redeemOfferCodeAction(IDLE, code === null ? new FormData() : choice({ code }));
  const REFUSED = { status: "error", error: BILLING_REFUSAL_MESSAGES.code_refused };

  it("checks the code for the verified account, then opens a one-time Checkout", async () => {
    await expect(submitCode(" sem-7k3m-9qrt-2vwx ")).rejects.toThrow(
      "redirect:https://checkout.stripe.test/c/pay/cs_test_1",
    );
    expect(serviceRpc).toHaveBeenCalledWith("check_offer_code", {
      p_user: USER,
      p_code: "sem-7k3m-9qrt-2vwx",
    });
    // The signed-in client never asks about a code.
    expect(userClient.rpc).not.toHaveBeenCalledWith("check_offer_code", expect.anything());
    expect(stripe.prices.list).toHaveBeenCalledWith({
      lookup_keys: ["learn_individual_semester_v1"],
      active: true,
      limit: 1,
    });
    const params = stripe.checkout.sessions.create.mock.calls[0] as unknown as [
      Stripe.Checkout.SessionCreateParams,
    ];
    expect(params[0]).toMatchObject({
      mode: "payment",
      client_reference_id: ORG,
      metadata: { org_id: ORG, offer_code_id: CODE_ID },
      success_url:
        "https://learn.example/author/workspace/billing/return?session_id={CHECKOUT_SESSION_ID}",
      cancel_url: "https://learn.example/author/workspace",
    });
    expect(params[0]).not.toHaveProperty("subscription_data");
  });

  it("gives one sentence for every refusal: refused, blank, too long, a subscription", async () => {
    codeReply = { data: null, error: { code: "PT403" } };
    expect(await submitCode()).toEqual(REFUSED);
    codeReply = { data: [{ code_id: CODE_ID, offer: "team_semester" }], error: null };
    expect(await submitCode(null)).toEqual(REFUSED);
    expect(await submitCode("   ")).toEqual(REFUSED);
    expect(await submitCode("x".repeat(65))).toEqual(REFUSED);
    stripeState.subscriptions = [subscription({ status: "active" })];
    expect(await submitCode()).toEqual(REFUSED);
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });

  it("counts each press on the caller's network, and stops at ten in fifteen minutes", async () => {
    requestHeaders = new Headers({
      host: "learn.example",
      "x-forwarded-proto": "https",
      "x-vercel-id": "iad1::test",
      "x-vercel-forwarded-for": "203.0.113.7",
    });
    codeReply = { data: null, error: { code: "PT403" } };
    for (let i = 0; i < 10; i += 1) expect(await submitCode()).toEqual(REFUSED);
    expect(await submitCode()).toEqual({
      status: "error",
      error: BILLING_REFUSAL_MESSAGES.rate_limited,
    });
    expect(serviceRpc).toHaveBeenCalledTimes(10);
    expect(rateLimitStore.hits()).toEqual(
      Array.from({ length: 11 }, () => ({ bucket: "offer_code_redeem", key: "203.0.113.7" })),
    );
  });

  it("says the database could not answer, and logs no code", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    codeReply = { data: null, error: { code: "08006" } };
    expect(await submitCode()).toEqual({ status: "error", error: BILLING_REFUSAL_MESSAGES.failed });
    expect(JSON.stringify(error.mock.calls)).not.toContain("7K3M");
    error.mockRestore();
  });

  it("says billing is not available without Stripe set up, checking no code", async () => {
    vi.unstubAllEnvs();
    expect(await submitCode()).toEqual({
      status: "error",
      error: BILLING_REFUSAL_MESSAGES.not_configured,
    });
    expect(serviceRpc).not.toHaveBeenCalled();
  });

  it("sends a signed-out visitor to sign in", async () => {
    claims = null;
    await expect(submitCode()).rejects.toThrow(/^redirect:\/sign-in/);
  });
});

describe("the Checkout return page, for a semester pass (#663)", () => {
  it("grants the pass at once through the service role, and thanks them", async () => {
    stripeState.session = {
      mode: "payment",
      payment_status: "paid",
      metadata: { org_id: ORG, offer_code_id: CODE_ID },
    };
    await expect(returnTo("cs_test_sem1")).rejects.toThrow(
      "redirect:/author/workspace?billing=started",
    );
    expect(serviceRpc).toHaveBeenCalledWith("grant_semester", {
      p_org: ORG,
      p_code_id: CODE_ID,
      p_checkout_session_id: "cs_test_sem1",
    });
  });
});
