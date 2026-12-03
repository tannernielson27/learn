import { describe, expect, it, vi } from "vitest";
import { BAND_CAPS } from "./args.mjs";
import {
  BAND_TEACHERS,
  INVOICE_FOOTER,
  PROGRAM_DISCOUNTS,
  PROGRAM_LIST_PRICES,
  createProgramInvoice,
  formatCents,
  programNet,
} from "./invoice.mjs";

describe("programNet: list prices (ADR 0020)", () => {
  it("names the same teachers per band as the trial and contract commands", () => {
    expect(BAND_TEACHERS).toEqual(BAND_CAPS);
  });

  it("is the band's list price with no discount", () => {
    expect(PROGRAM_LIST_PRICES).toEqual({ S: 180000, M: 360000, L: 600000 });
    for (const band of ["S", "M", "L"] as const) {
      expect(programNet({ band, discounts: [] })).toEqual({
        ok: true,
        band,
        list: PROGRAM_LIST_PRICES[band],
        lines: [],
        net: PROGRAM_LIST_PRICES[band],
        term: "year",
      });
    }
  });

  it("takes XL's list price from the quoted amount, and only for XL", () => {
    expect(programNet({ band: "XL", amount: 950000, discounts: [] })).toMatchObject({
      ok: true,
      list: 950000,
      net: 950000,
    });
    expect(programNet({ band: "XL", discounts: [] })).toEqual({
      ok: false,
      error: "XL is quoted: give its yearly price in cents with --amount.",
    });
    for (const amount of [0, -5, 1.5, Number.NaN]) {
      expect(programNet({ band: "XL", amount, discounts: [] }).ok).toBe(false);
    }
    expect(programNet({ band: "M", amount: 100, discounts: [] })).toEqual({
      ok: false,
      error: "--amount is only for XL. S, M and L have list prices.",
    });
  });

  it("refuses an unknown band", () => {
    expect(programNet({ band: "Q", discounts: [] })).toEqual({
      ok: false,
      error: '"Q" is not a band: S, M, L or XL.',
    });
  });
});

describe("programNet: each discount on its own", () => {
  it.each([
    ["founding", 20, "Founding school discount (20%, locked for 2 years)"],
    ["multi_year_2", 10, "Two-year commitment (10%)"],
    ["multi_year_3", 15, "Three-year commitment (15%)"],
    ["sign_by_5", 5, "Sign-by discount (5%)"],
    ["sign_by_10", 10, "Sign-by discount (10%)"],
  ])("%s takes %i%% of list, as a named line", (code, percent, label) => {
    const result = programNet({ band: "M", discounts: [code] });
    const off = (360000 * percent) / 100;
    expect(result).toEqual({
      ok: true,
      band: "M",
      list: 360000,
      lines: [{ code, label, amount: -off }],
      net: 360000 - off,
      term: "year",
    });
    expect(PROGRAM_DISCOUNTS[code as keyof typeof PROGRAM_DISCOUNTS].label).toBe(label);
  });

  it("pilot is one term at 40% of the annual price, outside the 70% guard", () => {
    expect(programNet({ band: "L", discounts: ["pilot"] })).toEqual({
      ok: true,
      band: "L",
      list: 600000,
      lines: [
        {
          code: "pilot",
          label: "Pilot: one term at 40% of the annual price (credited to the first year)",
          amount: -360000,
        },
      ],
      net: 240000,
      term: "pilot",
    });
  });

  it("small_program sets S to $1,200 a year, outside the 70% guard", () => {
    expect(programNet({ band: "S", discounts: ["small_program"] })).toEqual({
      ok: true,
      band: "S",
      list: 180000,
      lines: [
        {
          code: "small_program",
          label: "Small program set price: $1,200 a year for 6 to 10 teachers",
          amount: -60000,
        },
      ],
      net: 120000,
      term: "year",
    });
  });

  it("rounds a percentage of a quoted XL price to the cent", () => {
    const result = programNet({ band: "XL", amount: 1234567, discounts: ["sign_by_5"] });
    expect(result).toMatchObject({ ok: true, lines: [{ amount: -61728 }], net: 1172839 });
  });

  it("reads codes in any case, with stray spaces", () => {
    expect(programNet({ band: "S", discounts: [" Founding "] })).toMatchObject({
      ok: true,
      lines: [{ code: "founding" }],
    });
  });
});

describe("programNet: stacking and the 70% guard", () => {
  it("adds percentages of list, one named line each, in the order given", () => {
    expect(programNet({ band: "L", discounts: ["multi_year_2", "founding"] })).toEqual({
      ok: true,
      band: "L",
      list: 600000,
      lines: [
        { code: "multi_year_2", label: "Two-year commitment (10%)", amount: -60000 },
        {
          code: "founding",
          label: "Founding school discount (20%, locked for 2 years)",
          amount: -120000,
        },
      ],
      net: 420000,
      term: "year",
    });
  });

  it("allows exactly 70% of list", () => {
    expect(programNet({ band: "S", discounts: ["founding", "sign_by_10"] })).toMatchObject({
      ok: true,
      net: 126000,
    });
  });

  it("refuses a first-year net under 70% of list, naming the numbers", () => {
    expect(programNet({ band: "M", discounts: ["founding", "multi_year_3"] })).toEqual({
      ok: false,
      error:
        "Refused by the discount guard: founding + multi_year_3 take 35% off, so the first year " +
        "would be $2,340.00 against a list of $3,600.00. The first-year net may not go below 70% " +
        "of list ($2,520.00). Drop a discount.",
    });
    expect(
      programNet({
        band: "XL",
        amount: 1000000,
        discounts: ["founding", "multi_year_2", "sign_by_5"],
      }).ok,
    ).toBe(false);
  });

  it("refuses an unknown or repeated code, two multi-year or two sign-by discounts", () => {
    expect(programNet({ band: "S", discounts: ["loyalty"] })).toEqual({
      ok: false,
      error:
        '"loyalty" is not a discount: founding, multi_year_2, multi_year_3, sign_by_5, ' +
        "sign_by_10, pilot or small_program.",
    });
    expect(programNet({ band: "S", discounts: ["founding", "founding"] })).toEqual({
      ok: false,
      error: "founding is given twice.",
    });
    expect(programNet({ band: "S", discounts: ["multi_year_2", "multi_year_3"] })).toEqual({
      ok: false,
      error: "Choose one multi-year discount: multi_year_2 or multi_year_3.",
    });
    expect(programNet({ band: "S", discounts: ["sign_by_5", "sign_by_10"] })).toEqual({
      ok: false,
      error: "Choose one sign-by discount: sign_by_5 or sign_by_10.",
    });
  });

  it("keeps small_program to band S and alone", () => {
    for (const band of ["M", "L"]) {
      expect(programNet({ band, discounts: ["small_program"] })).toEqual({
        ok: false,
        error: "small_program is for band S only (6 to 10 teachers).",
      });
    }
    expect(programNet({ band: "XL", amount: 500000, discounts: ["small_program"] }).ok).toBe(false);
    expect(programNet({ band: "S", discounts: ["small_program", "founding"] })).toEqual({
      ok: false,
      error: "small_program is a set price: it takes no further discount.",
    });
  });

  it("keeps pilot alone", () => {
    expect(programNet({ band: "S", discounts: ["founding", "pilot"] })).toEqual({
      ok: false,
      error: "pilot is one term at 40% of annual: it takes no further discount.",
    });
  });
});

describe("formatCents", () => {
  it("writes US dollars with cents", () => {
    expect(formatCents(180000)).toBe("$1,800.00");
    expect(formatCents(61728)).toBe("$617.28");
  });
});

// ---------------------------------------------------------------------------
// The command, against a fake Supabase and a fake Stripe. Nothing reaches either.
// ---------------------------------------------------------------------------

const ORG = "00000000-0000-0000-0000-000000000001";
const WORKSPACE = {
  org_id: ORG,
  workspace_name: "Mercy College",
  subscription_id: null,
  subscription_status: null,
  cancel_at_period_end: false,
  livemode: null,
  subscription_counts: false,
};

type Row = { stripe_customer_id: string; livemode: boolean } | null;

function fakeDb(options: { workspace?: object | null; billing?: Row; billingError?: object } = {}) {
  const workspace = options.workspace === undefined ? WORKSPACE : options.workspace;
  const eq = vi.fn(() => ({
    maybeSingle: async () => ({
      data: options.billing ?? null,
      error: options.billingError ?? null,
    }),
  }));
  const select = vi.fn(() => ({ eq }));
  return {
    rpc: vi.fn(async (name: string) =>
      name === "program_workspace"
        ? { data: workspace ? [workspace] : [], error: null }
        : { data: null, error: { message: `unexpected ${name}` } },
    ),
    from: vi.fn(() => ({ select })),
    select,
    eq,
  };
}

type Params = Record<string, unknown>;

function fakeStripe(
  seed: {
    customers?: Array<Params & { id: string }>;
    searchable?: Array<Params & { id: string }>;
    prices?: Array<Params & { id: string }>;
    failItem?: boolean;
  } = {},
) {
  const customers = [...(seed.customers ?? [])];
  const prices = seed.prices ?? [
    { id: "price_s", lookup_key: "learn_program_s_v1", unit_amount: 180000, active: true },
    { id: "price_m", lookup_key: "learn_program_m_v1", unit_amount: 360000, active: true },
    { id: "price_l", lookup_key: "learn_program_l_v1", unit_amount: 600000, active: true },
  ];
  const items: Params[] = [];
  let n = 0;
  const stripe = {
    customers: {
      retrieve: vi.fn(async (id: string) => {
        const found = customers.find((c) => c.id === id);
        if (!found) throw new Error(`No such customer: '${id}'`);
        return found;
      }),
      search: vi.fn(async () => ({ data: seed.searchable ?? [] })),
      create: vi.fn(async (params: Params) => {
        const created = { id: `cus_new${++n}`, ...params };
        customers.push(created);
        return created;
      }),
      update: vi.fn(async (id: string, params: Params) => ({ id, ...params })),
    },
    prices: {
      list: vi.fn(async (params: { lookup_keys: string[] }) => ({
        data: prices.filter((p) => params.lookup_keys.includes(p.lookup_key as string)),
      })),
    },
    invoices: {
      create: vi.fn(async (params: Params) => ({
        id: "in_draft1",
        status: "draft",
        hosted_invoice_url: null,
        ...params,
      })),
      finalizeInvoice: vi.fn(async (id: string) => ({
        id,
        status: "open",
        hosted_invoice_url: `https://invoice.stripe.com/i/${id}`,
      })),
      sendInvoice: vi.fn(async (id: string) => ({
        id,
        status: "open",
        hosted_invoice_url: `https://invoice.stripe.com/i/${id}`,
      })),
    },
    invoiceItems: {
      create: vi.fn(async (params: Params) => {
        if (seed.failItem && items.length === 1) throw new Error("Stripe is down");
        items.push(params);
        return { id: `ii_${items.length}`, ...params };
      }),
    },
  };
  return { stripe, items, customers };
}

const ARGS: {
  email: string;
  band: string;
  amount: number | null;
  discounts: string[];
  po: string | null;
  termStart: string | null;
  send: boolean;
} = {
  email: "pat@school.edu",
  band: "M",
  amount: null,
  discounts: ["founding"],
  po: "PO-123",
  termStart: "2027-01-01",
  send: false,
};

const run = (
  db: ReturnType<typeof fakeDb>,
  fake: ReturnType<typeof fakeStripe>,
  args: Partial<typeof ARGS> & Record<string, unknown> = {},
  stripeMode: "test" | "live" = "test",
) => createProgramInvoice(db, { stripe: fake.stripe, stripeMode }, { ...ARGS, ...args });

describe("createProgramInvoice: the customer", () => {
  it("creates a customer with metadata.org_id when the workspace has none, and writes no row", async () => {
    const db = fakeDb();
    const fake = fakeStripe();
    const result = await run(db, fake);
    expect(db.rpc).toHaveBeenCalledWith("program_workspace", { p_founder_email: "pat@school.edu" });
    expect(db.select).toHaveBeenCalledWith("stripe_customer_id, livemode");
    expect(db.eq).toHaveBeenCalledWith("org_id", ORG);
    expect(fake.stripe.customers.search).toHaveBeenCalledWith({
      query: `metadata['org_id']:'${ORG}'`,
      limit: 1,
    });
    expect(fake.stripe.customers.create).toHaveBeenCalledWith(
      { email: "pat@school.edu", name: "Mercy College", metadata: { org_id: ORG } },
      { idempotencyKey: `learn-program-customer-${ORG}` },
    );
    expect(result).toMatchObject({
      status: "drafted",
      customerId: "cus_new1",
      customer: "created",
    });
    // workspace_billing is the sync's alone: the script reads it, never writes it.
    expect(db.from).toHaveBeenCalledTimes(1);
  });

  it("reuses the customer workspace_billing names", async () => {
    const db = fakeDb({ billing: { stripe_customer_id: "cus_row", livemode: false } });
    const fake = fakeStripe({
      customers: [{ id: "cus_row", email: "billing@school.edu", metadata: { org_id: ORG } }],
    });
    const result = await run(db, fake);
    expect(fake.stripe.customers.retrieve).toHaveBeenCalledWith("cus_row");
    expect(fake.stripe.customers.search).not.toHaveBeenCalled();
    expect(fake.stripe.customers.create).not.toHaveBeenCalled();
    expect(fake.stripe.customers.update).not.toHaveBeenCalled();
    expect(result).toMatchObject({ customerId: "cus_row", customer: "reused" });
  });

  it("gives a reused customer without an address the founder's, so the invoice can be sent", async () => {
    const db = fakeDb({ billing: { stripe_customer_id: "cus_row", livemode: false } });
    const fake = fakeStripe({
      customers: [{ id: "cus_row", email: null, metadata: { org_id: ORG } }],
    });
    await run(db, fake);
    expect(fake.stripe.customers.update).toHaveBeenCalledWith("cus_row", {
      email: "pat@school.edu",
    });
  });

  it("reuses a customer an earlier invoice made, found by metadata.org_id", async () => {
    const db = fakeDb();
    const fake = fakeStripe({
      searchable: [{ id: "cus_earlier", email: "pat@school.edu", metadata: { org_id: ORG } }],
    });
    const result = await run(db, fake);
    expect(fake.stripe.customers.create).not.toHaveBeenCalled();
    expect(result).toMatchObject({ customerId: "cus_earlier", customer: "reused" });
  });

  it("refuses a workspace whose customer is in the other Stripe mode, before any Stripe call", async () => {
    const db = fakeDb({ billing: { stripe_customer_id: "cus_live", livemode: true } });
    const fake = fakeStripe();
    expect(await run(db, fake, {}, "test")).toEqual({
      status: "stripe_mode_mismatch",
      workspace: "Mercy College",
    });
    expect(fake.stripe.customers.retrieve).not.toHaveBeenCalled();
    expect(fake.stripe.invoices.create).not.toHaveBeenCalled();
  });

  it("refuses a deleted customer", async () => {
    const db = fakeDb({ billing: { stripe_customer_id: "cus_gone", livemode: false } });
    const fake = fakeStripe({ customers: [{ id: "cus_gone", deleted: true }] });
    expect(await run(db, fake)).toEqual({ status: "customer_deleted", workspace: "Mercy College" });
    expect(fake.stripe.invoices.create).not.toHaveBeenCalled();
  });

  it("refuses an unknown founder, calling no Stripe at all", async () => {
    const db = fakeDb({ workspace: null });
    const fake = fakeStripe();
    expect(await run(db, fake)).toEqual({ status: "unknown_founder" });
    expect(fake.stripe.customers.search).not.toHaveBeenCalled();
    expect(fake.stripe.invoices.create).not.toHaveBeenCalled();
  });

  it("throws when workspace_billing cannot be read", async () => {
    const db = fakeDb({ billingError: { code: "42501", message: "permission denied" } });
    await expect(run(db, fakeStripe())).rejects.toThrow(
      "reading workspace_billing failed (42501): permission denied",
    );
    await expect(
      run(fakeDb({ billingError: { message: "timeout" } }), fakeStripe()),
    ).rejects.toThrow("reading workspace_billing failed (no code): timeout");
  });
});

describe("createProgramInvoice: the draft", () => {
  it("builds a send_invoice draft, net 30, bank transfer and ACH, with a footer and the PO", async () => {
    const fake = fakeStripe();
    await run(fakeDb(), fake);
    expect(fake.stripe.invoices.create).toHaveBeenCalledWith({
      customer: "cus_new1",
      collection_method: "send_invoice",
      days_until_due: 30,
      auto_advance: false,
      pending_invoice_items_behavior: "exclude",
      currency: "usd",
      description: "LeaRN Program, band M (up to 40 teachers): one year from 2027-01-01.",
      payment_settings: {
        payment_method_types: ["us_bank_account", "customer_balance"],
        payment_method_options: {
          customer_balance: {
            funding_type: "bank_transfer",
            bank_transfer: { type: "us_bank_transfer" },
          },
        },
      },
      footer: INVOICE_FOOTER,
      custom_fields: [{ name: "PO number", value: "PO-123" }],
      metadata: {
        org_id: ORG,
        learn_program_band: "M",
        learn_program_discounts: "founding",
        learn_program_term: "year",
      },
    });
    expect(INVOICE_FOOTER).toContain("[mailing address]");
    expect(INVOICE_FOOTER).toContain("check");
  });

  it("adds the band's catalog price and one named negative line per discount", async () => {
    const fake = fakeStripe();
    const result = await run(fakeDb(), fake, { discounts: ["multi_year_2", "founding"] });
    expect(fake.stripe.prices.list).toHaveBeenCalledWith({
      lookup_keys: ["learn_program_m_v1"],
      active: true,
      limit: 1,
    });
    const start = Date.UTC(2027, 0, 1) / 1000;
    const end = Date.UTC(2028, 0, 1) / 1000;
    expect(fake.items).toEqual([
      {
        customer: "cus_new1",
        invoice: "in_draft1",
        pricing: { price: "price_m" },
        description: "LeaRN Program, band M (up to 40 teachers), one year",
        period: { start, end },
      },
      {
        customer: "cus_new1",
        invoice: "in_draft1",
        amount: -36000,
        currency: "usd",
        description: "Two-year commitment (10%)",
        period: { start, end },
      },
      {
        customer: "cus_new1",
        invoice: "in_draft1",
        amount: -72000,
        currency: "usd",
        description: "Founding school discount (20%, locked for 2 years)",
        period: { start, end },
      },
    ]);
    expect(result).toMatchObject({ net: 252000, list: 360000 });
  });

  it("puts XL's quoted amount on its own line, with no catalog price", async () => {
    const fake = fakeStripe();
    await run(fakeDb(), fake, {
      band: "XL",
      amount: 900000,
      discounts: [],
      po: null,
      termStart: null,
    });
    expect(fake.stripe.prices.list).not.toHaveBeenCalled();
    expect(fake.items).toEqual([
      {
        customer: "cus_new1",
        invoice: "in_draft1",
        amount: 900000,
        currency: "usd",
        description: "LeaRN Program, band XL (quoted), one year",
      },
    ]);
    const created = fake.stripe.invoices.create.mock.calls[0][0];
    expect(created).not.toHaveProperty("custom_fields");
    expect(created.description).toBe("LeaRN Program, band XL (quoted): one year.");
    expect(created.metadata).toMatchObject({ learn_program_discounts: "" });
  });

  it("describes a pilot as one term, with no year-long period", async () => {
    const fake = fakeStripe();
    await run(fakeDb(), fake, { band: "S", discounts: ["pilot"] });
    expect(fake.stripe.invoices.create.mock.calls[0][0]).toMatchObject({
      description: "LeaRN Program pilot, band S (up to 15 teachers): one term from 2027-01-01.",
      metadata: { learn_program_term: "pilot" },
    });
    expect(fake.items[0]).toMatchObject({
      description: "LeaRN Program, band S (up to 15 teachers), one year",
    });
    for (const item of fake.items) expect(item).not.toHaveProperty("period");
  });

  it("stays a draft without --send: nothing finalized, nothing sent, no hosted URL yet", async () => {
    const fake = fakeStripe();
    const result = await run(fakeDb(), fake);
    expect(fake.stripe.invoices.finalizeInvoice).not.toHaveBeenCalled();
    expect(fake.stripe.invoices.sendInvoice).not.toHaveBeenCalled();
    expect(result).toEqual({
      status: "drafted",
      workspace: "Mercy College",
      invoiceId: "in_draft1",
      hostedUrl: null,
      dashboardUrl: "https://dashboard.stripe.com/test/invoices/in_draft1",
      customerId: "cus_new1",
      customer: "created",
      list: 360000,
      net: 288000,
    });
  });

  it("finalizes and sends with --send, and answers the hosted URL", async () => {
    const fake = fakeStripe();
    const result = await run(fakeDb(), fake, { send: true }, "live");
    expect(fake.stripe.invoices.finalizeInvoice).toHaveBeenCalledWith("in_draft1", {
      auto_advance: false,
    });
    expect(fake.stripe.invoices.sendInvoice).toHaveBeenCalledWith("in_draft1");
    expect(fake.stripe.invoices.finalizeInvoice.mock.invocationCallOrder[0]).toBeGreaterThan(
      fake.stripe.invoiceItems.create.mock.invocationCallOrder[1],
    );
    expect(result).toMatchObject({
      status: "sent",
      hostedUrl: "https://invoice.stripe.com/i/in_draft1",
      dashboardUrl: "https://dashboard.stripe.com/invoices/in_draft1",
    });
  });

  it("refuses when the catalog has no Program price, before making anything", async () => {
    const fake = fakeStripe({ prices: [] });
    expect(await run(fakeDb(), fake)).toEqual({
      status: "no_price",
      workspace: "Mercy College",
      lookupKey: "learn_program_m_v1",
    });
    expect(fake.stripe.invoices.create).not.toHaveBeenCalled();
  });

  it("refuses a catalog price whose amount is not the list price", async () => {
    const fake = fakeStripe({
      prices: [{ id: "price_m", lookup_key: "learn_program_m_v1", unit_amount: 1, active: true }],
    });
    expect(await run(fakeDb(), fake)).toMatchObject({ status: "no_price" });
    expect(fake.stripe.invoices.create).not.toHaveBeenCalled();
  });

  it("refuses a combination the guard refuses, before any call", async () => {
    const db = fakeDb();
    const fake = fakeStripe();
    expect(await run(db, fake, { discounts: ["founding", "multi_year_3"] })).toMatchObject({
      status: "refused",
      error: expect.stringContaining("70% of list"),
    });
    expect(db.rpc).not.toHaveBeenCalled();
    expect(fake.stripe.invoices.create).not.toHaveBeenCalled();
  });

  it("says so when the invoice was finalized but the send failed", async () => {
    const fake = fakeStripe();
    fake.stripe.invoices.sendInvoice.mockRejectedValueOnce("network");
    await expect(run(fakeDb(), fake, { send: true })).rejects.toThrow(
      "network. The invoice in_draft1 is finalized but was not sent: send it from the dashboard.",
    );
  });

  it("answers a null hosted URL when Stripe gives none", async () => {
    const fake = fakeStripe();
    fake.stripe.invoices.sendInvoice.mockResolvedValueOnce({ id: "in_draft1" } as never);
    expect(await run(fakeDb(), fake, { send: true })).toMatchObject({ hostedUrl: null });
  });

  it("throws when program_workspace fails", async () => {
    const db = fakeDb();
    db.rpc.mockResolvedValueOnce({ data: null, error: { message: "timeout" } });
    await expect(run(db, fakeStripe())).rejects.toThrow(
      "program_workspace failed (no code): timeout",
    );
  });

  it("names the draft left behind when a line fails, and sends nothing", async () => {
    const fake = fakeStripe({ failItem: true });
    await expect(run(fakeDb(), fake, { send: true })).rejects.toThrow(
      "Stripe is down. The draft in_draft1 was left in Stripe unsent: delete it in the dashboard.",
    );
    expect(fake.stripe.invoices.finalizeInvoice).not.toHaveBeenCalled();
    expect(fake.stripe.invoices.sendInvoice).not.toHaveBeenCalled();
  });
});
