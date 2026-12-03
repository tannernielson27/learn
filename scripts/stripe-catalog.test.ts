import { describe, expect, it, vi } from "vitest";
import { PRICE_LOOKUP_KEYS } from "../src/lib/billing/stripeConfig";
import {
  CATALOG_PRICES,
  CATALOG_PRODUCTS,
  PORTAL_FEATURES,
  PORTAL_METADATA,
  PROGRAM_PRICE_LOOKUP_KEYS,
  catalogExitCode,
  checkCatalogKey,
  ensureCatalog,
  formatCatalog,
  listAll,
  parseCatalogArgs,
} from "./stripe-catalog-lib.mjs";

type Obj = Record<string, unknown> & { id: string };

/** A Stripe account in memory: just the lists, retrieves, creates and updates the catalog uses. */
function fakeAccount(seed: { products?: Obj[]; prices?: Obj[]; portals?: Obj[] } = {}) {
  const products = [...(seed.products ?? [])];
  const prices = [...(seed.prices ?? [])];
  const portals = [...(seed.portals ?? [])];
  let n = 0;
  const page = (data: Obj[]) => Promise.resolve({ data, has_more: false });
  const stripe = {
    products: {
      list: vi.fn((params: { active?: boolean }) =>
        page(products.filter((p) => params.active === undefined || p.active === params.active)),
      ),
      retrieve: vi.fn(async (id: string) => {
        const product = products.find((p) => p.id === id);
        if (!product) throw new Error(`No such product: '${id}'`);
        return product;
      }),
      create: vi.fn(async (params: Record<string, unknown>) => {
        const product = { id: `prod_${++n}`, active: true, ...params };
        products.push(product);
        return product;
      }),
      update: vi.fn(async (id: string, params: Record<string, unknown>) => {
        const product = products.find((p) => p.id === id);
        if (!product) throw new Error(`No such product: '${id}'`);
        Object.assign(product, params);
        return product;
      }),
    },
    prices: {
      list: vi.fn((params: { lookup_keys: string[] }) =>
        page(prices.filter((p) => params.lookup_keys.includes(p.lookup_key as string))),
      ),
      create: vi.fn(async (params: Record<string, unknown>) => {
        // Stripe answers recurring: null and type one_time for a price made without recurring.
        const { recurring = null, ...rest } = params as { recurring?: object };
        const type = recurring ? "recurring" : "one_time";
        const price = { id: `price_${++n}`, active: true, type, recurring, ...rest };
        prices.push(price);
        return price;
      }),
    },
    billingPortal: {
      configurations: {
        list: vi.fn(() => page(portals)),
        create: vi.fn(async (params: Record<string, unknown>) => {
          const portal = { id: `bpc_${++n}`, active: true, ...params };
          portals.push(portal);
          return portal;
        }),
      },
    },
  };
  return { stripe, products, prices, portals };
}

const TEAM_METADATA = { learn_catalog: "workspace" };
const INDIVIDUAL_METADATA = { learn_catalog: "individual" };
const PROGRAM_METADATA = { learn_catalog: "program" };

/** The $39.99 monthly price as #518 made it, live and in the sandbox, on "LeaRN workspace". */
const legacyAccount = () =>
  fakeAccount({
    products: [{ id: "prod_ws", active: true, name: "LeaRN workspace", metadata: TEAM_METADATA }],
    prices: [
      {
        id: "price_team_month",
        active: true,
        product: "prod_ws",
        lookup_key: "learn_monthly_v1",
        unit_amount: 3999,
        currency: "usd",
        type: "recurring",
        recurring: { interval: "month", interval_count: 1 },
      },
    ],
  });

describe("the catalog's prices", () => {
  it("are the nine of ADR 0020, in US cents", () => {
    expect(
      CATALOG_PRICES.map(({ lookupKey, product, unitAmount, currency, interval }) => [
        lookupKey,
        product,
        unitAmount,
        currency,
        interval,
      ]),
    ).toEqual([
      ["learn_individual_monthly_v1", "individual", 1499, "usd", "month"],
      ["learn_individual_annual_v1", "individual", 12900, "usd", "year"],
      ["learn_individual_semester_v1", "individual", 6900, "usd", null],
      ["learn_monthly_v1", "team", 3999, "usd", "month"],
      ["learn_team_annual_v1", "team", 39900, "usd", "year"],
      ["learn_team_semester_v1", "team", 19900, "usd", null],
      ["learn_program_s_v1", "program", 180000, "usd", null],
      ["learn_program_m_v1", "program", 360000, "usd", null],
      ["learn_program_l_v1", "program", 600000, "usd", null],
    ]);
    expect(CATALOG_PRODUCTS.map(({ plan, name }) => [plan, name])).toEqual([
      ["individual", "LeaRN Individual"],
      ["team", "LeaRN Team"],
      ["program", "LeaRN Program"],
    ]);
  });

  it("names each Program price's band, and only Program prices are invoice-only", () => {
    expect(
      CATALOG_PRICES.filter((price) => price.invoiceOnly).map(({ lookupKey, band }) => [
        lookupKey,
        band,
      ]),
    ).toEqual([
      ["learn_program_s_v1", "S"],
      ["learn_program_m_v1", "M"],
      ["learn_program_l_v1", "L"],
    ]);
    expect(PROGRAM_PRICE_LOOKUP_KEYS).toEqual({
      S: "learn_program_s_v1",
      M: "learn_program_m_v1",
      L: "learn_program_l_v1",
    });
  });

  it("carry exactly the lookup keys the app asks Checkout for (stripeConfig.ts)", () => {
    const fromApp = Object.entries(PRICE_LOOKUP_KEYS).flatMap(([plan, cadences]) =>
      Object.entries(cadences).map(([cadence, key]) => [plan, cadence, key]),
    );
    // Program prices go on invoices only (#666); Checkout never offers them.
    const fromCatalog = CATALOG_PRICES.filter((price) => !price.invoiceOnly).map(
      ({ product, cadence, lookupKey }) => [product, cadence, lookupKey],
    );
    expect(fromCatalog.sort()).toEqual(fromApp.sort());
  });
});

describe("ensureCatalog", () => {
  it("creates three products, nine prices and the portal on an empty account", async () => {
    const account = fakeAccount();
    const lines = await ensureCatalog(account.stripe);
    expect(lines.map((l) => [l.what, l.outcome, l.detail])).toEqual([
      ["product", "created", "LeaRN Individual"],
      ["product", "created", "LeaRN Team"],
      ["product", "created", "LeaRN Program"],
      ["price", "created", "learn_individual_monthly_v1"],
      ["price", "created", "learn_individual_annual_v1"],
      ["price", "created", "learn_individual_semester_v1"],
      ["price", "created", "learn_monthly_v1"],
      ["price", "created", "learn_team_annual_v1"],
      ["price", "created", "learn_team_semester_v1"],
      ["price", "created", "learn_program_s_v1"],
      ["price", "created", "learn_program_m_v1"],
      ["price", "created", "learn_program_l_v1"],
      ["portal", "created", undefined],
    ]);
    expect(account.products).toHaveLength(3);
    expect(account.prices).toHaveLength(9);
    expect(account.stripe.products.create).toHaveBeenNthCalledWith(1, {
      name: "LeaRN Individual",
      description: "LeaRN for one teacher.",
      metadata: INDIVIDUAL_METADATA,
    });
    expect(account.stripe.products.create).toHaveBeenNthCalledWith(2, {
      name: "LeaRN Team",
      description: "LeaRN for one workspace, up to 10 teachers.",
      metadata: TEAM_METADATA,
    });
    expect(account.stripe.products.create).toHaveBeenNthCalledWith(3, {
      name: "LeaRN Program",
      description: "LeaRN for a nursing program, invoiced yearly (ADR 0020).",
      metadata: PROGRAM_METADATA,
    });
    const created = account.stripe.prices.create.mock.calls.map(([params]) => params);
    expect(created[0]).toEqual({
      product: "prod_1",
      unit_amount: 1499,
      currency: "usd",
      recurring: { interval: "month", interval_count: 1 },
      lookup_key: "learn_individual_monthly_v1",
      nickname: "LeaRN Individual monthly",
    });
    expect(created[3]).toEqual({
      product: "prod_2",
      unit_amount: 3999,
      currency: "usd",
      recurring: { interval: "month", interval_count: 1 },
      lookup_key: "learn_monthly_v1",
      nickname: "LeaRN Team monthly",
    });
    expect(created[4]).toMatchObject({
      product: "prod_2",
      unit_amount: 39900,
      recurring: { interval: "year", interval_count: 1 },
      lookup_key: "learn_team_annual_v1",
    });
    const portal = account.stripe.billingPortal.configurations.create.mock.calls[0][0];
    expect(portal.metadata).toEqual(PORTAL_METADATA);
    expect(portal.features).toEqual({
      customer_update: { enabled: false },
      invoice_history: { enabled: true },
      payment_method_update: { enabled: true },
      subscription_cancel: { enabled: true, mode: "at_period_end", proration_behavior: "none" },
      subscription_update: { enabled: false, trial_update_behavior: "continue_trial" },
    });
    expect(catalogExitCode(lines)).toBe(0);
  });

  it("makes the two semester prices one-time: no recurring at all", async () => {
    const account = fakeAccount();
    await ensureCatalog(account.stripe);
    const semester = account.stripe.prices.create.mock.calls
      .map(([params]) => params)
      .filter((params) => String(params.lookup_key).endsWith("_semester_v1"));
    expect(semester).toEqual([
      {
        product: "prod_1",
        unit_amount: 6900,
        currency: "usd",
        lookup_key: "learn_individual_semester_v1",
        nickname: "LeaRN Individual semester",
      },
      {
        product: "prod_2",
        unit_amount: 19900,
        currency: "usd",
        lookup_key: "learn_team_semester_v1",
        nickname: "LeaRN Team semester",
      },
    ]);
    for (const params of semester) expect(params).not.toHaveProperty("recurring");
  });

  it("makes the three Program prices one-time, on the Program product, for invoices", async () => {
    const account = fakeAccount();
    await ensureCatalog(account.stripe);
    const program = account.stripe.prices.create.mock.calls
      .map(([params]) => params)
      .filter((params) => String(params.lookup_key).startsWith("learn_program_"));
    expect(program).toEqual([
      {
        product: "prod_3",
        unit_amount: 180000,
        currency: "usd",
        lookup_key: "learn_program_s_v1",
        nickname: "LeaRN Program band S yearly (invoice)",
      },
      {
        product: "prod_3",
        unit_amount: 360000,
        currency: "usd",
        lookup_key: "learn_program_m_v1",
        nickname: "LeaRN Program band M yearly (invoice)",
      },
      {
        product: "prod_3",
        unit_amount: 600000,
        currency: "usd",
        lookup_key: "learn_program_l_v1",
        nickname: "LeaRN Program band L yearly (invoice)",
      },
    ]);
    for (const params of program) expect(params).not.toHaveProperty("recurring");
  });

  it("adds only the Program product and prices to an account that has the other six", async () => {
    const account = fakeAccount();
    await ensureCatalog(account.stripe);
    // The account as #660 left it: the Program product and its prices never made.
    account.products.splice(2);
    account.prices.splice(6);
    account.stripe.products.create.mockClear();
    account.stripe.prices.create.mockClear();
    const lines = await ensureCatalog(account.stripe);
    expect(lines.filter((l) => l.outcome !== "found").map((l) => [l.outcome, l.detail])).toEqual([
      ["created", "LeaRN Program"],
      ["created", "learn_program_s_v1"],
      ["created", "learn_program_m_v1"],
      ["created", "learn_program_l_v1"],
    ]);
    expect(account.stripe.products.create).toHaveBeenCalledTimes(1);
    expect(account.stripe.prices.create).toHaveBeenCalledTimes(3);
    expect(catalogExitCode(lines)).toBe(0);
  });

  it("refuses to change a Program price made recurring or at another amount", async () => {
    const account = fakeAccount();
    await ensureCatalog(account.stripe);
    const s = account.prices.find((p) => p.lookup_key === "learn_program_s_v1")!;
    Object.assign(s, {
      unit_amount: 150000,
      type: "recurring",
      recurring: { interval: "year", interval_count: 1 },
    });
    account.stripe.prices.create.mockClear();
    const lines = await ensureCatalog(account.stripe);
    expect(lines.find((l) => l.outcome === "mismatch")).toMatchObject({
      what: "price",
      detail:
        "learn_program_s_v1: unit_amount is 150000, not 180000; it is recurring every year, " +
        "not one-time. A new price needs a new lookup key",
    });
    expect(account.stripe.prices.create).not.toHaveBeenCalled();
    expect(catalogExitCode(lines)).toBe(1);
  });

  it("finds everything on a second run and creates nothing", async () => {
    const account = fakeAccount();
    await ensureCatalog(account.stripe);
    const second = await ensureCatalog(account.stripe);
    expect(second.map((l) => l.outcome)).toEqual(Array(13).fill("found"));
    expect(account.products).toHaveLength(3);
    expect(account.prices).toHaveLength(9);
    expect(account.portals).toHaveLength(1);
    expect(account.stripe.products.create).toHaveBeenCalledTimes(3);
    expect(account.stripe.products.update).not.toHaveBeenCalled();
    expect(account.stripe.prices.create).toHaveBeenCalledTimes(9);
    expect(catalogExitCode(second)).toBe(0);
  });

  it("reuses the existing learn_monthly_v1, renames its product LeaRN Team, and adds the rest", async () => {
    const account = legacyAccount();
    const lines = await ensureCatalog(account.stripe);
    expect(lines.map((l) => [l.what, l.outcome, l.id])).toEqual([
      ["product", "created", "prod_1"],
      ["product", "updated", "prod_ws"],
      ["product", "created", "prod_2"],
      ["price", "created", "price_3"],
      ["price", "created", "price_4"],
      ["price", "created", "price_5"],
      ["price", "found", "price_team_month"],
      ["price", "created", "price_6"],
      ["price", "created", "price_7"],
      ["price", "created", "price_8"],
      ["price", "created", "price_9"],
      ["price", "created", "price_10"],
      ["portal", "created", "bpc_11"],
    ]);
    expect(lines[1].detail).toBe('renamed "LeaRN workspace" to "LeaRN Team"');
    expect(account.stripe.products.update).toHaveBeenCalledTimes(1);
    expect(account.stripe.products.update).toHaveBeenCalledWith("prod_ws", { name: "LeaRN Team" });
    expect(account.prices.filter((p) => p.lookup_key === "learn_monthly_v1")).toHaveLength(1);
    const team = account.prices.filter((p) => p.product === "prod_ws").map((p) => p.lookup_key);
    expect(team).toEqual(["learn_monthly_v1", "learn_team_annual_v1", "learn_team_semester_v1"]);

    const again = await ensureCatalog(account.stripe);
    expect(again.map((l) => l.outcome)).toEqual(Array(13).fill("found"));
    expect(account.stripe.products.update).toHaveBeenCalledTimes(1);
  });

  it("finds the team product through learn_monthly_v1 when its metadata is gone, and adds the metadata", async () => {
    const account = legacyAccount();
    account.products[0].metadata = {};
    const lines = await ensureCatalog(account.stripe);
    expect(lines[1]).toMatchObject({ what: "product", outcome: "updated", id: "prod_ws" });
    expect(account.stripe.products.retrieve).not.toHaveBeenCalled();
    expect(account.stripe.products.update).toHaveBeenCalledWith("prod_ws", {
      name: "LeaRN Team",
      metadata: TEAM_METADATA,
    });
  });

  it("fetches the price's product when it is not among the active ones", async () => {
    const account = legacyAccount();
    Object.assign(account.products[0], { active: false, metadata: {}, name: "LeaRN Team" });
    const lines = await ensureCatalog(account.stripe);
    expect(account.stripe.products.retrieve).toHaveBeenCalledWith("prod_ws");
    expect(lines[1]).toEqual({
      what: "product",
      outcome: "updated",
      id: "prod_ws",
      detail: "LeaRN Team: metadata added",
    });
    expect(account.stripe.products.update).toHaveBeenCalledWith("prod_ws", {
      metadata: TEAM_METADATA,
    });
  });

  it("finds a product by its metadata and adds only its missing prices", async () => {
    const account = fakeAccount({
      products: [
        { id: "prod_other", active: true, name: "Something else", metadata: {} },
        { id: "prod_ind", active: true, name: "LeaRN Individual", metadata: INDIVIDUAL_METADATA },
      ],
    });
    const lines = await ensureCatalog(account.stripe);
    expect(lines[0]).toMatchObject({ what: "product", outcome: "found", id: "prod_ind" });
    // Team and Program.
    expect(account.stripe.products.create).toHaveBeenCalledTimes(2);
    expect(account.stripe.prices.create.mock.calls[0][0].product).toBe("prod_ind");
  });

  it.each([
    [
      "another amount",
      { unit_amount: 2999 },
      "learn_monthly_v1: unit_amount is 2999, not 3999. A new price needs a new lookup key",
    ],
    [
      "another interval",
      { recurring: { interval: "year", interval_count: 1 } },
      "learn_monthly_v1: interval is year, not month. A new price needs a new lookup key",
    ],
    [
      "another interval count",
      { recurring: { interval: "month", interval_count: 3 } },
      "learn_monthly_v1: interval_count is 3, not 1. A new price needs a new lookup key",
    ],
    [
      "one-time where recurring is wanted",
      { type: "one_time", recurring: null },
      "learn_monthly_v1: it is one-time, not recurring every month. A new price needs a new lookup key",
    ],
    [
      "another currency, archived",
      { currency: "eur", active: false },
      "learn_monthly_v1: it is archived; currency is eur, not usd. A new price needs a new lookup key",
    ],
  ])(
    "refuses a price with the right key but %s, and creates nothing at all",
    async (_, terms, detail) => {
      const account = legacyAccount();
      Object.assign(account.prices[0], terms);
      const lines = await ensureCatalog(account.stripe);
      expect(lines.find((l) => l.outcome === "mismatch")).toEqual({
        what: "price",
        outcome: "mismatch",
        id: "price_team_month",
        detail,
      });
      expect(account.stripe.products.create).not.toHaveBeenCalled();
      expect(account.stripe.products.update).not.toHaveBeenCalled();
      expect(account.stripe.prices.create).not.toHaveBeenCalled();
      expect(account.stripe.billingPortal.configurations.create).not.toHaveBeenCalled();
      expect(lines.filter((l) => l.outcome === "skipped").map((l) => l.detail)).toEqual([
        "LeaRN Individual: not created until the mismatch is settled",
        "LeaRN Team: not updated until the mismatch is settled",
        "LeaRN Program: not created until the mismatch is settled",
        "learn_individual_monthly_v1: not created until the mismatch is settled",
        "learn_individual_annual_v1: not created until the mismatch is settled",
        "learn_individual_semester_v1: not created until the mismatch is settled",
        "learn_team_annual_v1: not created until the mismatch is settled",
        "learn_team_semester_v1: not created until the mismatch is settled",
        "learn_program_s_v1: not created until the mismatch is settled",
        "learn_program_m_v1: not created until the mismatch is settled",
        "learn_program_l_v1: not created until the mismatch is settled",
        "the portal configuration: not checked until the mismatch is settled",
      ]);
      expect(catalogExitCode(lines)).toBe(1);
    },
  );

  it("refuses a recurring price under a semester key", async () => {
    const account = fakeAccount({
      products: [
        { id: "prod_ind", active: true, name: "LeaRN Individual", metadata: INDIVIDUAL_METADATA },
      ],
      prices: [
        {
          id: "price_sem",
          active: true,
          product: { id: "prod_ind" },
          lookup_key: "learn_individual_semester_v1",
          unit_amount: 6900,
          currency: "usd",
          type: "recurring",
          recurring: { interval: "month", interval_count: 5 },
        },
      ],
    });
    const lines = await ensureCatalog(account.stripe);
    expect(lines.find((l) => l.outcome === "mismatch")?.detail).toBe(
      "learn_individual_semester_v1: it is recurring every 5 months, not one-time. A new price needs a new lookup key",
    );
    expect(account.stripe.prices.create).not.toHaveBeenCalled();
  });

  it("refuses a price that sits on the other plan's product", async () => {
    const account = legacyAccount();
    account.products.push({
      id: "prod_ind",
      active: true,
      name: "LeaRN Individual",
      metadata: INDIVIDUAL_METADATA,
    });
    account.prices.push({
      id: "price_wrong",
      active: true,
      product: "prod_ws",
      lookup_key: "learn_individual_monthly_v1",
      unit_amount: 1499,
      currency: "usd",
      type: "recurring",
      recurring: { interval: "month", interval_count: 1 },
    });
    const lines = await ensureCatalog(account.stripe);
    expect(lines.find((l) => l.outcome === "mismatch")).toMatchObject({
      id: "price_wrong",
      detail:
        "learn_individual_monthly_v1: it is on product prod_ws, not LeaRN Individual (prod_ind). A new price needs a new lookup key",
    });
    expect(account.stripe.prices.create).not.toHaveBeenCalled();
    expect(account.stripe.products.update).not.toHaveBeenCalled();
  });

  it("refuses when both plans would share one product", async () => {
    const account = legacyAccount();
    account.products[0].metadata = {};
    account.prices.push({
      id: "price_ind",
      active: true,
      product: "prod_ws",
      lookup_key: "learn_individual_monthly_v1",
      unit_amount: 1499,
      currency: "usd",
      type: "recurring",
      recurring: { interval: "month", interval_count: 1 },
    });
    const lines = await ensureCatalog(account.stripe);
    expect(lines.find((l) => l.outcome === "mismatch")).toMatchObject({
      what: "product",
      id: "prod_ws",
      detail: "LeaRN Team: prod_ws already holds LeaRN Individual's prices",
    });
    expect(account.stripe.products.update).not.toHaveBeenCalled();
    expect(account.stripe.prices.create).not.toHaveBeenCalled();
  });

  it("asks Stripe for all nine lookup keys in one list", async () => {
    const account = fakeAccount();
    await ensureCatalog(account.stripe);
    expect(account.stripe.prices.list).toHaveBeenCalledWith({
      lookup_keys: CATALOG_PRICES.map((price) => price.lookupKey),
      limit: 10,
    });
  });

  it("reports a portal configuration that drifted, and leaves it", async () => {
    const account = fakeAccount({
      portals: [
        { id: "bpc_default", active: true, metadata: {}, features: {} },
        {
          id: "bpc_learn",
          active: true,
          metadata: PORTAL_METADATA,
          features: {
            ...PORTAL_FEATURES,
            subscription_cancel: { ...PORTAL_FEATURES.subscription_cancel, mode: "immediately" },
          },
        },
      ],
    });
    const lines = await ensureCatalog(account.stripe);
    const portal = lines[lines.length - 1];
    expect(portal).toMatchObject({ what: "portal", outcome: "mismatch", id: "bpc_learn" });
    expect(portal.detail).toBe('subscription_cancel.mode is "immediately"');
    expect(account.stripe.billingPortal.configurations.create).not.toHaveBeenCalled();
    expect(catalogExitCode(lines)).toBe(1);
  });
});

describe("checkCatalogKey", () => {
  it("refuses a live key without --live, and --live with a test key", () => {
    expect(checkCatalogKey("sk_live_fake", { live: false })).toMatchObject({ ok: false });
    expect(checkCatalogKey("rk_live_fake", { live: false })).toMatchObject({ ok: false });
    expect(checkCatalogKey("sk_live_fake", { live: true })).toEqual({
      ok: true,
      key: "sk_live_fake",
      mode: "live",
    });
    expect(checkCatalogKey("sk_test_fake", { live: true })).toMatchObject({ ok: false });
    expect(checkCatalogKey(" sk_test_fake ", { live: false })).toEqual({
      ok: true,
      key: "sk_test_fake",
      mode: "test",
    });
  });

  it("refuses a missing or wrong-shaped key without echoing it", () => {
    for (const key of [undefined, "", "pk_test_publishable", "whsec_x"]) {
      const result = checkCatalogKey(key, { live: false });
      expect(result.ok).toBe(false);
      if (!result.ok && key) expect(result.reason).not.toContain(key);
    }
  });
});

describe("parseCatalogArgs", () => {
  it("reads --live and --help, skips pnpm's --, and refuses anything else", () => {
    expect(parseCatalogArgs([])).toEqual({ live: false, help: false });
    expect(parseCatalogArgs(["--", "--live"])).toEqual({ live: true, help: false });
    expect(parseCatalogArgs(["-h"])).toEqual({ live: false, help: true });
    expect(() => parseCatalogArgs(["--force"])).toThrow("unknown argument: --force");
  });
});

describe("listAll and formatCatalog", () => {
  it("follows has_more with starting_after", async () => {
    const list = vi
      .fn()
      .mockResolvedValueOnce({ data: [{ id: "a" }, { id: "b" }], has_more: true })
      .mockResolvedValueOnce({ data: [{ id: "c" }], has_more: false });
    expect(await listAll(list, { active: true })).toEqual([{ id: "a" }, { id: "b" }, { id: "c" }]);
    expect(list.mock.calls[1][0]).toEqual({ active: true, limit: 100, starting_after: "b" });
  });

  it("prints one line per object, found or created", () => {
    const text = formatCatalog(
      [
        { what: "product", outcome: "found", id: "prod_1", detail: "LeaRN workspace" },
        { what: "price", outcome: "created", id: "price_1" },
        { what: "price", outcome: "skipped", id: "-", detail: "learn_team_annual_v1: not created" },
      ],
      "test",
    );
    expect(text).toBe(
      [
        "Stripe catalog (test mode):",
        "FOUND    product prod_1  LeaRN workspace",
        "CREATED  price   price_1",
        "SKIPPED  price   -  learn_team_annual_v1: not created",
      ].join("\n"),
    );
  });
});
