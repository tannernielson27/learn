import { describe, expect, it, vi } from "vitest";
import {
  extendContract,
  formatGrants,
  grantContract,
  grantTrial,
  listGrants,
  revokeProgram,
  stripeKeyMode,
} from "./commands.mjs";

type Reply = { data: unknown; error: { code?: string; message?: string } | null };

/** A Supabase client whose rpc answers by function name. */
function client(replies: Record<string, Reply>) {
  return {
    rpc: vi.fn<(name: string, args?: Record<string, unknown>) => Promise<Reply>>(
      async (name) => replies[name] ?? { data: null, error: { message: `no reply for ${name}` } },
    ),
  };
}

/** A fake Stripe: only the one call the script makes. Never the network. */
function fakeStripe(fail = false) {
  return {
    subscriptions: {
      update: vi.fn(async (id: string, params: Record<string, unknown>) => {
        if (fail) throw new Error("No such subscription");
        return { id, ...params };
      }),
    },
  };
}

const CONTRACT = {
  email: "pat@school.edu",
  band: "L",
  cap: null,
  starts: "2027-01-01",
  ends: "2027-08-31",
  ref: "INV-1",
  note: "Mercy College",
  replaceSubscription: false,
};

const WORKSPACE = {
  org_id: "00000000-0000-0000-0000-000000000001",
  workspace_name: "Mercy College",
  subscription_id: null,
  subscription_status: null,
  cancel_at_period_end: false,
  livemode: null,
  subscription_counts: false,
};

const SUBSCRIBED = {
  ...WORKSPACE,
  subscription_id: "sub_123",
  subscription_status: "active",
  livemode: false,
  subscription_counts: true,
};

const GRANTED: Reply = {
  data: [{ status: "granted", grant_id: "g1", expires_at: "2027-09-01T06:00:00+00:00" }],
  error: null,
};

describe("grantTrial", () => {
  it("sends the address, band, cap, note and who granted it", async () => {
    const c = client({
      grant_program_trial: {
        data: [{ status: "granted", grant_id: "g1", expires_at: "2027-01-02T00:00:00Z" }],
        error: null,
      },
    });
    expect(
      await grantTrial(c, { email: "fay@school.edu", band: "XL", cap: 120, note: "Pilot" }),
    ).toEqual({ status: "granted", expiresAt: "2027-01-02T00:00:00Z" });
    expect(c.rpc).toHaveBeenCalledWith("grant_program_trial", {
      p_founder_email: "fay@school.edu",
      p_band: "XL",
      p_teacher_cap: 120,
      p_note: "Pilot",
      p_created_by: "owner",
    });
  });

  it("returns a refusal's status", async () => {
    const c = client({
      grant_program_trial: { data: [{ status: "trial_used", expires_at: null }], error: null },
    });
    expect(
      await grantTrial(c, { email: "fay@school.edu", band: "S", cap: null, note: null }),
    ).toEqual({ status: "trial_used", expiresAt: null });
  });

  it("throws on a database error, naming the code", async () => {
    const c = client({
      grant_program_trial: { data: null, error: { code: "42501", message: "permission denied" } },
    });
    await expect(
      grantTrial(c, { email: "fay@school.edu", band: "S", cap: null, note: null }),
    ).rejects.toThrow("grant_program_trial failed (42501)");
  });
});

describe("grantContract", () => {
  it("grants a contract for a workspace with no subscription, and never calls Stripe", async () => {
    const c = client({
      program_workspace: { data: [WORKSPACE], error: null },
      grant_program: GRANTED,
    });
    const stripe = fakeStripe();
    expect(await grantContract(c, { stripe, stripeMode: "test" }, CONTRACT)).toEqual({
      status: "granted",
      expiresAt: "2027-09-01T06:00:00+00:00",
      workspace: "Mercy College",
      subscription: "none",
    });
    expect(c.rpc).toHaveBeenCalledWith("grant_program", {
      p_founder_email: "pat@school.edu",
      p_band: "L",
      p_teacher_cap: null,
      p_starts: "2027-01-01",
      p_ends: "2027-08-31",
      p_note: "Mercy College",
      p_contract_ref: "INV-1",
      p_created_by: "owner",
    });
    expect(stripe.subscriptions.update).not.toHaveBeenCalled();
  });

  it("an unknown founder stops before anything is granted", async () => {
    const c = client({ program_workspace: { data: [], error: null } });
    expect(await grantContract(c, { stripe: null, stripeMode: null }, CONTRACT)).toEqual({
      status: "unknown_founder",
    });
    expect(c.rpc).toHaveBeenCalledTimes(1);
  });

  it("a live subscription stops the contract unless it is to be replaced", async () => {
    const c = client({
      program_workspace: { data: [SUBSCRIBED], error: null },
      grant_program: GRANTED,
    });
    const stripe = fakeStripe();
    expect(await grantContract(c, { stripe, stripeMode: "test" }, CONTRACT)).toEqual({
      status: "has_subscription",
      workspace: "Mercy College",
      subscriptionStatus: "active",
    });
    expect(c.rpc).not.toHaveBeenCalledWith("grant_program", expect.anything());
    expect(stripe.subscriptions.update).not.toHaveBeenCalled();
  });

  it("with --replace-subscription, grants and then cancels the subscription at the period's end", async () => {
    const c = client({
      program_workspace: { data: [SUBSCRIBED], error: null },
      grant_program: GRANTED,
    });
    const stripe = fakeStripe();
    expect(
      await grantContract(
        c,
        { stripe, stripeMode: "test" },
        { ...CONTRACT, replaceSubscription: true },
      ),
    ).toEqual({
      status: "granted",
      expiresAt: "2027-09-01T06:00:00+00:00",
      workspace: "Mercy College",
      subscription: "cancelling",
    });
    expect(stripe.subscriptions.update).toHaveBeenCalledWith("sub_123", {
      cancel_at_period_end: true,
    });
    // The grant comes first: a refused contract never touches the subscription.
    const grantOrder = c.rpc.mock.invocationCallOrder[1]!;
    expect(grantOrder).toBeLessThan(stripe.subscriptions.update.mock.invocationCallOrder[0]!);
  });

  it("a refused contract leaves the subscription alone", async () => {
    const c = client({
      program_workspace: { data: [SUBSCRIBED], error: null },
      grant_program: { data: [{ status: "has_program", expires_at: null }], error: null },
    });
    const stripe = fakeStripe();
    expect(
      await grantContract(
        c,
        { stripe, stripeMode: "test" },
        { ...CONTRACT, replaceSubscription: true },
      ),
    ).toEqual({ status: "has_program", workspace: "Mercy College" });
    expect(stripe.subscriptions.update).not.toHaveBeenCalled();
  });

  it("a subscription already set to cancel does not stop the contract and is not touched", async () => {
    const c = client({
      program_workspace: { data: [{ ...SUBSCRIBED, cancel_at_period_end: true }], error: null },
      grant_program: GRANTED,
    });
    const stripe = fakeStripe();
    expect(await grantContract(c, { stripe, stripeMode: "test" }, CONTRACT)).toMatchObject({
      status: "granted",
      subscription: "already_cancelling",
    });
    expect(stripe.subscriptions.update).not.toHaveBeenCalled();
  });

  it("refuses to replace without a Stripe key, or with a key of the other mode, before granting", async () => {
    const c = client({
      program_workspace: { data: [SUBSCRIBED], error: null },
      grant_program: GRANTED,
    });
    const replace = { ...CONTRACT, replaceSubscription: true };
    expect(await grantContract(c, { stripe: null, stripeMode: null }, replace)).toEqual({
      status: "no_stripe_key",
      workspace: "Mercy College",
    });
    expect(await grantContract(c, { stripe: fakeStripe(), stripeMode: "live" }, replace)).toEqual({
      status: "stripe_mode_mismatch",
      workspace: "Mercy College",
    });
    expect(c.rpc).not.toHaveBeenCalledWith("grant_program", expect.anything());
  });

  it("reports a Stripe failure after the grant, so the owner cancels by hand", async () => {
    const c = client({
      program_workspace: { data: [SUBSCRIBED], error: null },
      grant_program: GRANTED,
    });
    expect(
      await grantContract(
        c,
        { stripe: fakeStripe(true), stripeMode: "test" },
        { ...CONTRACT, replaceSubscription: true },
      ),
    ).toEqual({
      status: "granted",
      expiresAt: "2027-09-01T06:00:00+00:00",
      workspace: "Mercy College",
      subscription: "cancel_failed",
      subscriptionError: "No such subscription",
    });
  });

  it("throws on a database error", async () => {
    const c = client({
      program_workspace: { data: null, error: { code: "PGRST202", message: "x" } },
    });
    await expect(grantContract(c, { stripe: null, stripeMode: null }, CONTRACT)).rejects.toThrow(
      "program_workspace failed (PGRST202)",
    );
  });
});

describe("extendContract, revokeProgram and listGrants", () => {
  it("extend sends the address and the new last day", async () => {
    const c = client({
      extend_program: {
        data: [{ status: "extended", expires_at: "2028-01-01T07:00:00Z" }],
        error: null,
      },
    });
    expect(await extendContract(c, { email: "pat@school.edu", ends: "2027-12-31" })).toEqual({
      status: "extended",
      expiresAt: "2028-01-01T07:00:00Z",
    });
    expect(c.rpc).toHaveBeenCalledWith("extend_program", {
      p_founder_email: "pat@school.edu",
      p_ends: "2027-12-31",
    });
  });

  it("revoke sends the address and reads the count", async () => {
    const c = client({
      revoke_program: { data: [{ status: "revoked", grants_revoked: 2 }], error: null },
    });
    expect(await revokeProgram(c, "pat@school.edu")).toEqual({ status: "revoked", grants: 2 });
    expect(c.rpc).toHaveBeenCalledWith("revoke_program", { p_founder_email: "pat@school.edu" });
  });

  it("list returns the rows", async () => {
    const c = client({ list_program_grants: { data: [{ kind: "program" }], error: null } });
    expect(await listGrants(c)).toEqual([{ kind: "program" }]);
  });
});

describe("formatGrants", () => {
  it("prints one line per grant: state, kind, address, workspace, teachers, dates, reference, note", () => {
    expect(
      formatGrants([
        {
          state: "active",
          kind: "program",
          founder_email: "pat@school.edu",
          workspace_name: "Mercy College",
          teacher_cap: 80,
          starts_on: "2027-01-01",
          expires_at: "2027-09-01T06:00:00+00:00",
          created_at: "2026-12-02T10:00:00Z",
          contract_ref: "INV-1",
          note: "3 campuses",
        },
        {
          state: "revoked",
          kind: "program_trial",
          founder_email: null,
          workspace_name: "Fay's workspace",
          teacher_cap: 15,
          starts_on: null,
          expires_at: "2027-01-01T10:00:00Z",
          created_at: "2026-12-02T10:00:00Z",
          contract_ref: null,
          note: null,
        },
      ]),
    ).toBe(
      [
        'active  contract pat@school.edu "Mercy College" 80 teachers 2027-01-01 to 2027-08-31 ref INV-1 (3 campuses)',
        'revoked trial    (no founder) "Fay\'s workspace" 15 teachers 2026-12-02 to 2027-01-01',
      ].join("\n"),
    );
    expect(formatGrants([])).toBe("No Program trials or contracts yet.");
  });
});

describe("stripeKeyMode", () => {
  it("reads a secret or restricted key's mode, and nothing else", () => {
    expect(stripeKeyMode("sk_live_abc")).toBe("live");
    expect(stripeKeyMode("rk_live_abc")).toBe("live");
    expect(stripeKeyMode(" sk_test_abc ")).toBe("test");
    expect(stripeKeyMode("rk_test_abc")).toBe("test");
    expect(stripeKeyMode("pk_live_abc")).toBeNull();
    expect(stripeKeyMode(undefined)).toBeNull();
    expect(stripeKeyMode("")).toBeNull();
  });
});
