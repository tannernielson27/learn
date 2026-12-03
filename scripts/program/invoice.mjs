// `program invoice` (#666, ADR 0020): a Program invoice for a school, drafted in Stripe for the
// owner to review, and finalized and sent only with --send. Program is never priced in the app or
// on the site; these numbers live here and in docs/sales.
//
// The Supabase client and the Stripe client are handed in, so the tests use fakes and nothing here
// ever reaches Stripe on its own. Nothing here grants access: the owner runs `program contract`
// when the school signs.
import { PROGRAM_PRICE_LOOKUP_KEYS } from "../stripe-catalog-lib.mjs";

/** Teachers per listed band, as BAND_CAPS in args.mjs (which imports this file; the test pins both). */
export const BAND_TEACHERS = Object.freeze({ S: 15, M: 40, L: 80 });

/** Yearly list prices in US cents (ADR 0020). XL is quoted. The catalog holds the same amounts. */
export const PROGRAM_LIST_PRICES = Object.freeze({ S: 180000, M: 360000, L: 600000 });

/** small_program's set price: $1,200 a year for 6 to 10 teachers, band S only. */
export const SMALL_PROGRAM_PRICE = 120000;

/** The first-year net may never go below this share of list (small_program and pilot aside). */
export const FLOOR_PERCENT = 70;

/** The pilot is one term at this share of the annual price, credited to the first year. */
export const PILOT_PERCENT = 40;

/**
 * The discount playbook (ADR 0020, docs/sales). `percent` discounts stack by adding their
 * percentages of list; each is its own named line on the invoice. `group` allows one per group.
 */
export const PROGRAM_DISCOUNTS = Object.freeze({
  founding: {
    percent: 20,
    label: "Founding school discount (20%, locked for 2 years)",
  },
  multi_year_2: { percent: 10, label: "Two-year commitment (10%)", group: "multi_year" },
  multi_year_3: { percent: 15, label: "Three-year commitment (15%)", group: "multi_year" },
  sign_by_5: { percent: 5, label: "Sign-by discount (5%)", group: "sign_by" },
  sign_by_10: { percent: 10, label: "Sign-by discount (10%)", group: "sign_by" },
  pilot: {
    label: `Pilot: one term at ${PILOT_PERCENT}% of the annual price (credited to the first year)`,
  },
  small_program: { label: "Small program set price: $1,200 a year for 6 to 10 teachers" },
});

const GROUP_ERRORS = {
  multi_year: "Choose one multi-year discount: multi_year_2 or multi_year_3.",
  sign_by: "Choose one sign-by discount: sign_by_5 or sign_by_10.",
};

const DOLLARS = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

/** "$1,800.00" for 180000. */
export function formatCents(cents) {
  return DOLLARS.format(cents / 100);
}

/**
 * The invoice's price lines from a band and the discount codes (pure; no I/O).
 *
 * `{ ok: true, band, list, lines: [{ code, label, amount }], net, term }`, each line's amount
 * negative, `term` "pilot" for a pilot and "year" otherwise; or `{ ok: false, error }` with the
 * sentence the owner reads.
 *
 * @param {{ band: string, amount?: number | null, discounts: readonly string[] }} input
 */
export function programNet({ band, amount = null, discounts }) {
  let list;
  if (band === "XL") {
    if (amount === null || amount === undefined) {
      return { ok: false, error: "XL is quoted: give its yearly price in cents with --amount." };
    }
    if (!Number.isInteger(amount) || amount <= 0) {
      return { ok: false, error: "--amount is a whole number of US cents, above zero." };
    }
    list = amount;
  } else if (band in PROGRAM_LIST_PRICES) {
    if (amount !== null && amount !== undefined) {
      return { ok: false, error: "--amount is only for XL. S, M and L have list prices." };
    }
    list = PROGRAM_LIST_PRICES[band];
  } else {
    return { ok: false, error: `"${band}" is not a band: S, M, L or XL.` };
  }

  const codes = discounts.map((code) => code.trim().toLowerCase());
  const seen = new Set();
  const groups = new Set();
  for (const code of codes) {
    const discount = PROGRAM_DISCOUNTS[code];
    if (!Object.hasOwn(PROGRAM_DISCOUNTS, code)) {
      return {
        ok: false,
        error: `"${code}" is not a discount: ${Object.keys(PROGRAM_DISCOUNTS)
          .join(", ")
          .replace(/, (?=[^,]*$)/, " or ")}.`,
      };
    }
    if (seen.has(code)) return { ok: false, error: `${code} is given twice.` };
    seen.add(code);
    if (discount.group) {
      if (groups.has(discount.group)) return { ok: false, error: GROUP_ERRORS[discount.group] };
      groups.add(discount.group);
    }
  }

  const line = (code, off) => ({ code, label: PROGRAM_DISCOUNTS[code].label, amount: -off });

  if (seen.has("small_program")) {
    if (band !== "S") {
      return { ok: false, error: "small_program is for band S only (6 to 10 teachers)." };
    }
    if (codes.length > 1) {
      return { ok: false, error: "small_program is a set price: it takes no further discount." };
    }
    const off = list - SMALL_PROGRAM_PRICE;
    return {
      ok: true,
      band,
      list,
      lines: [line("small_program", off)],
      net: SMALL_PROGRAM_PRICE,
      term: "year",
    };
  }

  if (seen.has("pilot")) {
    if (codes.length > 1) {
      return {
        ok: false,
        error: `pilot is one term at ${PILOT_PERCENT}% of annual: it takes no further discount.`,
      };
    }
    const net = Math.round((list * PILOT_PERCENT) / 100);
    return { ok: true, band, list, lines: [line("pilot", list - net)], net, term: "pilot" };
  }

  const lines = codes.map((code) =>
    line(code, Math.round((list * PROGRAM_DISCOUNTS[code].percent) / 100)),
  );
  const net = list + lines.reduce((sum, { amount: off }) => sum + off, 0);
  if (net * 100 < list * FLOOR_PERCENT) {
    const percent = codes.reduce((sum, code) => sum + PROGRAM_DISCOUNTS[code].percent, 0);
    return {
      ok: false,
      error:
        `Refused by the discount guard: ${codes.join(" + ")} take ${percent}% off, so the first ` +
        `year would be ${formatCents(net)} against a list of ${formatCents(list)}. The first-year ` +
        `net may not go below ${FLOOR_PERCENT}% of list ` +
        `(${formatCents(Math.ceil((list * FLOOR_PERCENT) / 100))}). Drop a discount.`,
    };
  }
  return { ok: true, band, list, lines, net, term: "year" };
}

/**
 * The invoice footer: how to pay by check. `[mailing address]` is a placeholder the owner fills in
 * the dashboard's invoice template before the first live send (docs/05, Selling a Program).
 */
export const INVOICE_FOOTER =
  "Payment is due within 30 days. Pay by US bank transfer or ACH from the payment page, or by " +
  "check payable to LeaRN, mailed to [mailing address], with the invoice number on the check. " +
  "Purchase orders are accepted: send yours and we will add its number to this invoice.";

function bandName(band) {
  return band === "XL"
    ? "band XL (quoted)"
    : `band ${band} (up to ${BAND_TEACHERS[band]} teachers)`;
}

/** Unix seconds of a YYYY-MM-DD day at 00:00 UTC, and of the same day a year later. */
function yearFrom(day) {
  const [y, m, d] = day.split("-").map(Number);
  return { start: Date.UTC(y, m - 1, d) / 1000, end: Date.UTC(y + 1, m - 1, d) / 1000 };
}

async function readBillingRow(client, orgId) {
  const { data, error } = await client
    .from("workspace_billing")
    .select("stripe_customer_id, livemode")
    .eq("org_id", orgId)
    .maybeSingle();
  if (error) {
    throw new Error(
      `reading workspace_billing failed (${error.code ?? "no code"}): ${error.message}`,
    );
  }
  return data ?? null;
}

/**
 * Drafts (and with `send`, finalizes and sends) a Program invoice for the founder's workspace.
 *
 * The customer: the one `workspace_billing` names (the workspace's Checkout customer), else one an
 * earlier invoice made (found by `metadata.org_id`), else a new one with `metadata.org_id`, as
 * Checkout makes them. `workspace_billing` is only read: the sync is its one writer, and a
 * customer with no subscription gives it nothing to write.
 *
 * Answers `{ status: "drafted" | "sent", invoiceId, hostedUrl, dashboardUrl, customerId,
 * customer: "created" | "reused", list, net, workspace }`, or a refusal: `refused` (with error),
 * `unknown_founder`, `stripe_mode_mismatch`, `customer_deleted`, `no_price` (with lookupKey).
 * Throws on a Stripe or database error, naming any draft it left behind.
 *
 * @param {any} client a Supabase service-role client
 * @param {{ stripe: any, stripeMode: "test" | "live" }} stripeDeps
 * @param {{ email: string, band: string, amount: number | null, discounts: string[], po: string | null, termStart: string | null, send: boolean }} args
 */
export async function createProgramInvoice(client, { stripe, stripeMode }, args) {
  const priced = programNet(args);
  if (!priced.ok) return { status: "refused", error: priced.error };

  const { data: rows, error } = await client.rpc("program_workspace", {
    p_founder_email: args.email,
  });
  if (error) {
    throw new Error(`program_workspace failed (${error.code ?? "no code"}): ${error.message}`);
  }
  const workspace = rows?.[0];
  if (!workspace) return { status: "unknown_founder" };
  const name = workspace.workspace_name;
  const orgId = workspace.org_id;

  const row = await readBillingRow(client, orgId);
  if (row && row.livemode !== (stripeMode === "live")) {
    return { status: "stripe_mode_mismatch", workspace: name };
  }

  let customerId;
  let customer = "reused";
  if (row) {
    const found = await stripe.customers.retrieve(row.stripe_customer_id);
    if (found.deleted) return { status: "customer_deleted", workspace: name };
    customerId = found.id;
    if (!found.email) await stripe.customers.update(customerId, { email: args.email });
  } else {
    const earlier = (
      await stripe.customers.search({ query: `metadata['org_id']:'${orgId}'`, limit: 1 })
    ).data[0];
    if (earlier) {
      customerId = earlier.id;
    } else {
      const created = await stripe.customers.create(
        { email: args.email, name, metadata: { org_id: orgId } },
        { idempotencyKey: `learn-program-customer-${orgId}` },
      );
      customerId = created.id;
      customer = "created";
    }
  }

  let priceId = null;
  if (args.band !== "XL") {
    const lookupKey = PROGRAM_PRICE_LOOKUP_KEYS[args.band];
    const price = (await stripe.prices.list({ lookup_keys: [lookupKey], active: true, limit: 1 }))
      .data[0];
    if (!price || price.unit_amount !== priced.list) {
      return { status: "no_price", workspace: name, lookupKey };
    }
    priceId = price.id;
  }

  const pilot = priced.term === "pilot";
  const from = args.termStart ? ` from ${args.termStart}` : "";
  const description = pilot
    ? `LeaRN Program pilot, ${bandName(args.band)}: one term${from}.`
    : `LeaRN Program, ${bandName(args.band)}: one year${from}.`;
  const period = args.termStart && !pilot ? { period: yearFrom(args.termStart) } : {};

  const invoice = await stripe.invoices.create({
    customer: customerId,
    collection_method: "send_invoice",
    days_until_due: 30,
    auto_advance: false,
    pending_invoice_items_behavior: "exclude",
    currency: "usd",
    description,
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
    ...(args.po ? { custom_fields: [{ name: "PO number", value: args.po }] } : {}),
    metadata: {
      org_id: orgId,
      learn_program_band: args.band,
      learn_program_discounts: priced.lines.map((line) => line.code).join(","),
      learn_program_term: priced.term,
    },
  });

  let sent = invoice;
  let finalized = false;
  try {
    const base = { customer: customerId, invoice: invoice.id };
    const product = `LeaRN Program, ${bandName(args.band)}, one year`;
    await stripe.invoiceItems.create(
      priceId
        ? { ...base, pricing: { price: priceId }, description: product, ...period }
        : { ...base, amount: priced.list, currency: "usd", description: product, ...period },
    );
    for (const line of priced.lines) {
      await stripe.invoiceItems.create({
        ...base,
        amount: line.amount,
        currency: "usd",
        description: line.label,
        ...period,
      });
    }
    if (args.send) {
      await stripe.invoices.finalizeInvoice(invoice.id, { auto_advance: false });
      finalized = true;
      sent = await stripe.invoices.sendInvoice(invoice.id);
    }
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    throw new Error(
      finalized
        ? `${message}. The invoice ${invoice.id} is finalized but was not sent: send it from the dashboard.`
        : `${message}. The draft ${invoice.id} was left in Stripe unsent: delete it in the dashboard.`,
    );
  }

  const dashboard = stripeMode === "live" ? "" : "test/";
  return {
    status: args.send ? "sent" : "drafted",
    workspace: name,
    invoiceId: invoice.id,
    hostedUrl: args.send ? (sent.hosted_invoice_url ?? null) : null,
    dashboardUrl: `https://dashboard.stripe.com/${dashboard}invoices/${invoice.id}`,
    customerId,
    customer,
    list: priced.list,
    net: priced.net,
  };
}
