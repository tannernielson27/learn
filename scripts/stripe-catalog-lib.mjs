// #518, #660: what `scripts/stripe-catalog.mjs` decides, kept free of I/O so it can be unit-tested
// (scripts/stripe-catalog.test.ts). The runner builds the Stripe client and prints.
//
// Idempotent by lookup, never by memory: each price is found by its lookup key, each product by
// its metadata (or by one of its prices), the Customer Portal configuration by its metadata.
// Something that exists is reported and left alone, with one exception: a product whose name (or
// missing metadata) is not the catalog's is updated, which is how #518's "LeaRN workspace" becomes
// "LeaRN Team" (ADR 0020). Something that exists with the wrong terms is reported as a mismatch
// for the owner to settle in the dashboard; the run then writes nothing at all and exits non-zero.

/**
 * The three products (ADR 0020). Team keeps #518's metadata, so the live product is found and
 * renamed rather than made again. Program (#666) is sold by the owner and only ever invoiced.
 */
export const CATALOG_PRODUCTS = [
  {
    plan: "individual",
    name: "LeaRN Individual",
    description: "LeaRN for one teacher.",
    metadata: { learn_catalog: "individual" },
  },
  {
    plan: "team",
    name: "LeaRN Team",
    description: "LeaRN for one workspace, up to 10 teachers.",
    metadata: { learn_catalog: "workspace" },
  },
  {
    plan: "program",
    name: "LeaRN Program",
    description: "LeaRN for a nursing program, invoiced yearly (ADR 0020).",
    metadata: { learn_catalog: "program" },
  },
];

/**
 * The nine prices (ADR 0020), US cents. `interval: null` is a one-time price: the semester pass,
 * whose five months the app grants, and the three Program prices. `cadence` matches
 * PRICE_LOOKUP_KEYS in src/lib/billing/stripeConfig.ts for every price but the `invoiceOnly`
 * ones, which the test holds to this list. A price's terms never change: new terms are a new
 * lookup key.
 *
 * Program (#666) is one-time, not recurring: a recurring price can only bill through a
 * subscription, and a school pays a yearly invoice (net 30, bank transfer or check, often against
 * a purchase order) that the owner drafts with `program invoice` and sends by hand. A one-time
 * price can sit on an invoice item, and nothing renews on its own; renewal is the owner's call.
 */
export const CATALOG_PRICES = [
  price("individual", "month", "learn_individual_monthly_v1", 1499, "month", "monthly"),
  price("individual", "year", "learn_individual_annual_v1", 12900, "year", "annual"),
  price("individual", "semester", "learn_individual_semester_v1", 6900, null, "semester"),
  price("team", "month", "learn_monthly_v1", 3999, "month", "monthly"),
  price("team", "year", "learn_team_annual_v1", 39900, "year", "annual"),
  price("team", "semester", "learn_team_semester_v1", 19900, null, "semester"),
  programPrice("S", "learn_program_s_v1", 180000),
  programPrice("M", "learn_program_m_v1", 360000),
  programPrice("L", "learn_program_l_v1", 600000),
];

/** The Program price of each listed band, by lookup key. XL is quoted and has none. */
export const PROGRAM_PRICE_LOOKUP_KEYS = Object.freeze(
  Object.fromEntries(
    CATALOG_PRICES.filter((want) => want.invoiceOnly).map((want) => [want.band, want.lookupKey]),
  ),
);

function price(product, cadence, lookupKey, unitAmount, interval, label) {
  const name = CATALOG_PRODUCTS.find((candidate) => candidate.plan === product).name;
  return {
    product,
    cadence,
    lookupKey,
    unitAmount,
    currency: "usd",
    interval,
    intervalCount: 1,
    nickname: `${name} ${label}`,
    /** @type {"S" | "M" | "L" | null} the Program band, for an invoice-only price */
    band: null,
    invoiceOnly: false,
  };
}

/** A yearly Program price: one-time, for an invoice item only. */
/** @param {"S" | "M" | "L"} band */
function programPrice(band, lookupKey, unitAmount) {
  return {
    ...price("program", "year", lookupKey, unitAmount, null, `band ${band} yearly (invoice)`),
    band,
    invoiceOnly: true,
  };
}

export const PORTAL_NAME = "LeaRN";
export const PORTAL_METADATA = { learn_catalog: "portal_v1" };

/** ADR 0016: cancel at period end, card and invoices, no plan changes, a trial keeps going. */
export const PORTAL_FEATURES = {
  customer_update: { enabled: false },
  invoice_history: { enabled: true },
  payment_method_update: { enabled: true },
  subscription_cancel: { enabled: true, mode: "at_period_end", proration_behavior: "none" },
  subscription_update: { enabled: false, trial_update_behavior: "continue_trial" },
};

export const USAGE = `Usage: pnpm stripe:catalog [-- --live]

Reads STRIPE_SECRET_KEY from the environment (pnpm stripe:catalog loads .env.local if it exists;
or: node --env-file=.env.local scripts/stripe-catalog.mjs). Finds or creates three products
(${CATALOG_PRODUCTS.map((product) => product.name).join(", ")}), nine prices by lookup key
(${CATALOG_PRICES.map((price) => price.lookupKey).join(", ")}),
and the Customer Portal configuration. Running it again changes nothing.

  --live   required to run with a live key (sk_live_, rk_live_). Without it a live key is refused.
  --help   this text.`;

/**
 * @param {readonly string[]} argv
 * @returns {{ live: boolean, help: boolean }}
 */
export function parseCatalogArgs(argv) {
  const options = { live: false, help: false };
  for (const arg of argv) {
    if (arg === "--") continue;
    if (arg === "--live") options.live = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else throw new Error(`unknown argument: ${arg}`);
  }
  return options;
}

/**
 * Whether the key may be used for this run. Never echoes the key.
 * @param {string | undefined} rawKey
 * @param {{ live: boolean }} options
 * @returns {{ ok: true, key: string, mode: "test" | "live" } | { ok: false, reason: string }}
 */
export function checkCatalogKey(rawKey, options) {
  const key = (rawKey ?? "").trim();
  if (!key) return { ok: false, reason: "STRIPE_SECRET_KEY is not set (see docs/05 §7.15 step 1)" };
  const mode = /^(sk|rk)_test_[A-Za-z0-9_]+$/.test(key)
    ? "test"
    : /^(sk|rk)_live_[A-Za-z0-9_]+$/.test(key)
      ? "live"
      : null;
  if (!mode) {
    return { ok: false, reason: "STRIPE_SECRET_KEY is not a secret or restricted key (sk_/rk_)" };
  }
  if (mode === "live" && !options.live) {
    return {
      ok: false,
      reason: "a live key: pass --live to change the live catalog (docs/05 §7.15 step 5)",
    };
  }
  if (mode === "test" && options.live) {
    return { ok: false, reason: "--live was passed with a test key; leave it off for a sandbox" };
  }
  return { ok: true, key, mode };
}

/**
 * Every item of a Stripe list, page by page.
 * @template T
 * @param {(params: Record<string, unknown>) => Promise<{ data: T[], has_more: boolean }>} list
 * @param {Record<string, unknown>} params
 * @returns {Promise<T[]>}
 */
export async function listAll(list, params) {
  const items = [];
  let startingAfter;
  for (;;) {
    const page = await list({
      ...params,
      limit: 100,
      ...(startingAfter ? { starting_after: startingAfter } : {}),
    });
    items.push(...page.data);
    if (!page.has_more || page.data.length === 0) return items;
    startingAfter = page.data[page.data.length - 1].id;
  }
}

/** @param {Record<string, string> | null | undefined} metadata @param {Record<string, string>} want */
function hasMetadata(metadata, want) {
  return Object.entries(want).every(([key, value]) => metadata?.[key] === value);
}

/** @param {{ interval: string | null, intervalCount: number }} terms */
function describeBilling(terms) {
  if (!terms.interval) return "one-time";
  return terms.intervalCount === 1
    ? `recurring every ${terms.interval}`
    : `recurring every ${terms.intervalCount} ${terms.interval}s`;
}

/** The id of a Stripe object field that may be expanded. */
function idOf(field) {
  return typeof field === "string" ? field : field?.id;
}

/**
 * What is wrong with a price that carries a catalog lookup key, or an empty list.
 * @param {any} price the Stripe price
 * @param {(typeof CATALOG_PRICES)[number]} want
 */
export function priceProblems(price, want) {
  const problems = [];
  if (!price.active) problems.push("it is archived");
  if (price.unit_amount !== want.unitAmount) {
    problems.push(`unit_amount is ${price.unit_amount}, not ${want.unitAmount}`);
  }
  if (price.currency !== want.currency) {
    problems.push(`currency is ${price.currency}, not ${want.currency}`);
  }
  const recurring = price.recurring ?? null;
  if (!recurring !== !want.interval) {
    const have = recurring
      ? describeBilling({ interval: recurring.interval, intervalCount: recurring.interval_count })
      : "one-time";
    problems.push(`it is ${have}, not ${describeBilling(want)}`);
  } else if (recurring) {
    if (recurring.interval !== want.interval) {
      problems.push(`interval is ${recurring.interval}, not ${want.interval}`);
    }
    if ((recurring.interval_count ?? 1) !== want.intervalCount) {
      problems.push(`interval_count is ${recurring.interval_count}, not ${want.intervalCount}`);
    }
  }
  return problems;
}

/** What differs between a portal configuration and PORTAL_FEATURES, or an empty list. */
export function portalProblems(configuration) {
  const problems = [];
  const features = configuration.features ?? {};
  for (const [feature, want] of Object.entries(PORTAL_FEATURES)) {
    for (const [field, value] of Object.entries(want)) {
      const have = features[feature]?.[field];
      if (have !== value) problems.push(`${feature}.${field} is ${JSON.stringify(have)}`);
    }
  }
  return problems;
}

/**
 * @typedef {{ what: "product" | "price" | "portal", outcome: "found" | "created" | "updated" | "mismatch" | "skipped", id: string, detail?: string }} CatalogLine
 */

const SKIPPED = "not created until the mismatch is settled";

/**
 * Finds or creates the three products, the nine prices and the portal configuration. Everything is
 * read first; if any price or product mismatches, nothing at all is written, and every line that
 * would have been a write says so (`skipped`).
 * @param {any} stripe a Stripe client, or a test double with the same few methods
 * @returns {Promise<CatalogLine[]>}
 */
export async function ensureCatalog(stripe) {
  // Stripe takes up to 10 lookup keys in one list, archived prices included unless filtered.
  const existingPrices = (
    await stripe.prices.list({
      lookup_keys: CATALOG_PRICES.map((want) => want.lookupKey),
      limit: 10,
    })
  ).data;
  const priceOf = (lookupKey) => existingPrices.find((found) => found.lookup_key === lookupKey);

  // Read: each product by metadata, else by the product one of its prices sits on.
  const activeProducts = await listAll((params) => stripe.products.list(params), { active: true });
  const productPlans = [];
  for (const want of CATALOG_PRODUCTS) {
    let found = activeProducts.find((candidate) => hasMetadata(candidate.metadata, want.metadata));
    if (!found) {
      const viaPrice = CATALOG_PRICES.filter((p) => p.product === want.plan)
        .map((p) => priceOf(p.lookupKey))
        .find(Boolean);
      if (viaPrice) {
        const id = idOf(viaPrice.product);
        found =
          activeProducts.find((candidate) => candidate.id === id) ??
          (await stripe.products.retrieve(id));
      }
    }
    productPlans.push({ want, found });
  }

  /** @type {Map<string, CatalogLine>} */
  const mismatches = new Map();
  const claimed = new Map();
  for (const { want, found } of productPlans) {
    if (!found) continue;
    const other = claimed.get(found.id);
    if (other) {
      mismatches.set(want.plan, {
        what: "product",
        outcome: "mismatch",
        id: found.id,
        detail: `${want.name}: ${found.id} already holds ${other.name}'s prices`,
      });
    } else {
      claimed.set(found.id, want);
    }
  }
  for (const want of CATALOG_PRICES) {
    const existing = priceOf(want.lookupKey);
    if (!existing) continue;
    const problems = priceProblems(existing, want);
    const product = productPlans.find((plan) => plan.want.plan === want.product);
    const productId = idOf(existing.product);
    if (product?.found && productId !== product.found.id) {
      problems.push(
        `it is on product ${productId}, not ${product.want.name} (${product.found.id})`,
      );
    }
    if (problems.length > 0) {
      mismatches.set(want.lookupKey, {
        what: "price",
        outcome: "mismatch",
        id: existing.id,
        detail: `${want.lookupKey}: ${problems.join("; ")}. A new price needs a new lookup key`,
      });
    }
  }
  const write = mismatches.size === 0;

  /** @type {CatalogLine[]} */
  const lines = [];
  const productIds = new Map();
  for (const { want, found } of productPlans) {
    const mismatch = mismatches.get(want.plan);
    if (mismatch) {
      lines.push(mismatch);
    } else if (!found) {
      if (write) {
        const created = await stripe.products.create({
          name: want.name,
          description: want.description,
          metadata: want.metadata,
        });
        productIds.set(want.plan, created.id);
        lines.push({ what: "product", outcome: "created", id: created.id, detail: want.name });
      } else {
        lines.push({
          what: "product",
          outcome: "skipped",
          id: "-",
          detail: `${want.name}: ${SKIPPED}`,
        });
      }
    } else {
      productIds.set(want.plan, found.id);
      const update = {};
      if (found.name !== want.name) update.name = want.name;
      if (!hasMetadata(found.metadata, want.metadata)) update.metadata = want.metadata;
      if (Object.keys(update).length === 0) {
        lines.push({ what: "product", outcome: "found", id: found.id, detail: want.name });
      } else if (write) {
        const detail = update.name
          ? `renamed ${JSON.stringify(found.name)} to ${JSON.stringify(want.name)}`
          : `${want.name}: metadata added`;
        await stripe.products.update(found.id, update);
        lines.push({ what: "product", outcome: "updated", id: found.id, detail });
      } else {
        lines.push({
          what: "product",
          outcome: "skipped",
          id: found.id,
          detail: `${want.name}: not updated until the mismatch is settled`,
        });
      }
    }
  }

  for (const want of CATALOG_PRICES) {
    const mismatch = mismatches.get(want.lookupKey);
    const existing = priceOf(want.lookupKey);
    if (mismatch) {
      lines.push(mismatch);
    } else if (existing) {
      lines.push({ what: "price", outcome: "found", id: existing.id, detail: want.lookupKey });
    } else if (write) {
      const created = await stripe.prices.create({
        product: productIds.get(want.product),
        unit_amount: want.unitAmount,
        currency: want.currency,
        // A one-time price is made without `recurring` at all.
        ...(want.interval
          ? { recurring: { interval: want.interval, interval_count: want.intervalCount } }
          : {}),
        lookup_key: want.lookupKey,
        nickname: want.nickname,
      });
      lines.push({ what: "price", outcome: "created", id: created.id, detail: want.lookupKey });
    } else {
      lines.push({
        what: "price",
        outcome: "skipped",
        id: "-",
        detail: `${want.lookupKey}: ${SKIPPED}`,
      });
    }
  }

  if (!write) {
    lines.push({
      what: "portal",
      outcome: "skipped",
      id: "-",
      detail: "the portal configuration: not checked until the mismatch is settled",
    });
    return lines;
  }

  const configurations = await listAll(
    (params) => stripe.billingPortal.configurations.list(params),
    { active: true },
  );
  const portal = configurations.find((candidate) =>
    hasMetadata(candidate.metadata, PORTAL_METADATA),
  );
  if (portal) {
    const problems = portalProblems(portal);
    lines.push(
      problems.length === 0
        ? { what: "portal", outcome: "found", id: portal.id }
        : { what: "portal", outcome: "mismatch", id: portal.id, detail: problems.join("; ") },
    );
  } else {
    const created = await stripe.billingPortal.configurations.create({
      name: PORTAL_NAME,
      features: PORTAL_FEATURES,
      metadata: PORTAL_METADATA,
    });
    lines.push({ what: "portal", outcome: "created", id: created.id });
  }

  return lines;
}

/** @param {CatalogLine[]} lines */
export function formatCatalog(lines, mode) {
  const rows = lines.map(
    ({ what, outcome, id, detail }) =>
      `${outcome.toUpperCase().padEnd(8)} ${what.padEnd(7)} ${id}${detail ? `  ${detail}` : ""}`,
  );
  return [`Stripe catalog (${mode} mode):`, ...rows].join("\n");
}

/** @param {CatalogLine[]} lines */
export function catalogExitCode(lines) {
  return lines.some((line) => line.outcome === "mismatch") ? 1 : 0;
}
