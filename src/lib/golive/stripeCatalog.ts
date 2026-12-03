/**
 * #669: the go-live line that reads the Stripe account itself. The `stripe` line says which keys
 * the site has; this one says whether the account behind them has every price the app asks for
 * and a webhook endpoint that hears every event it handles. It runs only with `STRIPE_SECRET_KEY`
 * in the environment of whoever runs `pnpm golive:check` (never `.env.local`), and makes two
 * read-only lists: prices by lookup key, and webhook endpoints. The expected terms come from the
 * catalog script's own list, so a price is judged exactly as `pnpm stripe:catalog` would judge it.
 */
import {
  CATALOG_PRICES,
  listAll,
  PROGRAM_PRICE_LOOKUP_KEYS,
  priceProblems,
} from "../../../scripts/stripe-catalog-lib.mjs";
import { PRICE_LOOKUP_KEYS, stripeKeyMode } from "../billing/stripeConfig.ts";
import { HANDLED_EVENTS } from "../billing/webhookEvents.ts";
import type { CheckResult } from "./types.ts";

export const STRIPE_CATALOG_ID = "stripe-catalog";

const TITLE =
  "the Stripe account has every plan price, and its webhook hears every event (docs/05 §7.15)";

/** The route Stripe posts to: src/app/api/stripe/webhook/route.ts. */
export const WEBHOOK_PATH = "/api/stripe/webhook";

/** www.learnursing.app and the bare domain that redirects to it (docs/05 §7.15 step 6). */
const PRODUCTION_HOSTS: readonly string[] = ["www.learnursing.app", "learnursing.app"];

/** `/api/health` on www.learnursing.app reports this project (docs/05 §7.16). */
const PRODUCTION_PROJECT_REF = "xptnbfrrqpzsdhuxilcr";

/** The fields read from a Stripe price; the rest are ignored. */
export interface CatalogPrice {
  id: string;
  lookup_key: string | null;
  active: boolean;
  unit_amount: number | null;
  currency: string;
  recurring: { interval: string; interval_count: number } | null;
}

/** The fields read from a Stripe webhook endpoint. */
export interface CatalogWebhookEndpoint {
  id: string;
  url: string;
  status: string;
  enabled_events: readonly string[];
}

interface Page<T> {
  data: T[];
  has_more: boolean;
}

/** The two list calls this line makes; a `Stripe` client has them, and so does a test double. */
export interface StripeCatalogClient {
  prices: { list(params: Record<string, unknown>): Promise<Page<CatalogPrice>> };
  webhookEndpoints: {
    list(params: Record<string, unknown>): Promise<Page<CatalogWebhookEndpoint>>;
  };
}

export interface StripeCatalogReading {
  mode: "test" | "live";
  prices: readonly CatalogPrice[];
  webhookEndpoints: readonly CatalogWebhookEndpoint[];
}

/** Every key the app asks Checkout for (PRICE_LOOKUP_KEYS), then the three Program keys. */
export function catalogLookupKeys(): string[] {
  const planKeys = Object.values(PRICE_LOOKUP_KEYS).flatMap((cadences) => Object.values(cadences));
  return [...planKeys, ...Object.values(PROGRAM_PRICE_LOOKUP_KEYS).map(String)];
}

/** Whether the run is against production: its site, or its Supabase project. */
export function isProductionTarget(siteUrl: string, expectedProject: string): boolean {
  return (
    PRODUCTION_HOSTS.includes(new URL(siteUrl).hostname) ||
    expectedProject === PRODUCTION_PROJECT_REF
  );
}

export type CatalogKeyDecision =
  | { kind: "manual" }
  | { kind: "refused"; reason: string }
  | { kind: "run"; key: string; mode: "test" | "live" };

/**
 * Whether the key may be used against this target, as `pnpm stripe:catalog` decides between test
 * and live: production is judged by its live account only, and a live key is used for nothing
 * else. Never echoes the key.
 */
export function decideCatalogKey(
  rawKey: string | null | undefined,
  production: boolean,
): CatalogKeyDecision {
  const key = (rawKey ?? "").trim();
  if (!key) return { kind: "manual" };
  const mode = stripeKeyMode(key);
  if (mode === "invalid") {
    return {
      kind: "refused",
      reason:
        "STRIPE_SECRET_KEY is not a secret or restricted key (sk_ or rk_), so it was not used",
    };
  }
  if (mode === "test" && production) {
    return {
      kind: "refused",
      reason:
        "STRIPE_SECRET_KEY is a test key and this is production, whose catalog is live: use a live key that can read Prices and Webhook Endpoints",
    };
  }
  if (mode === "live" && !production) {
    return {
      kind: "refused",
      reason:
        "STRIPE_SECRET_KEY is a live key and this is not production, which uses a sandbox: use that sandbox's test key",
    };
  }
  return { kind: "run", key, mode };
}

/** The line when the account was not read: MANUAL without a key, FAIL for a refused one. */
export function stripeCatalogLine(
  decision: Exclude<CatalogKeyDecision, { kind: "run" }>,
): CheckResult {
  if (decision.kind === "refused") {
    return { id: STRIPE_CATALOG_ID, title: TITLE, status: "fail", detail: decision.reason };
  }
  return {
    id: STRIPE_CATALOG_ID,
    title: TITLE,
    status: "manual",
    detail:
      "Stripe > Product catalog has the nine prices, and Developers > Webhooks has the endpoint with its ten events (docs/05 §7.15 steps 5-6, §7.15a step A); set STRIPE_SECRET_KEY in this shell to a key that can read Prices and Webhook Endpoints to have this checked",
  };
}

/** Reads the prices by lookup key and every webhook endpoint. Lists only: nothing is written. */
export async function readStripeCatalog(
  client: StripeCatalogClient,
  mode: "test" | "live",
): Promise<StripeCatalogReading> {
  // Stripe takes up to 10 lookup keys in one list, archived prices included.
  const prices = await client.prices.list({ lookup_keys: catalogLookupKeys(), limit: 10 });
  const webhookEndpoints: CatalogWebhookEndpoint[] = await listAll(
    (params: Record<string, unknown>) => client.webhookEndpoints.list(params),
    {},
  );
  return { mode, prices: prices.data, webhookEndpoints };
}

function priceFindings(prices: readonly CatalogPrice[], keys: readonly string[]): string[] {
  const missing: string[] = [];
  const wrong: string[] = [];
  for (const key of keys) {
    const want = CATALOG_PRICES.find((candidate) => candidate.lookupKey === key);
    if (!want) {
      wrong.push(`${key}: not in scripts/stripe-catalog-lib.mjs, so its terms are unknown`);
      continue;
    }
    const price = prices.find((candidate) => candidate.lookup_key === key);
    if (!price) {
      missing.push(key);
      continue;
    }
    const problems: string[] = priceProblems(price, want);
    if (problems.length > 0) wrong.push(`${key}: ${problems.join("; ")}`);
  }
  const findings = missing.length
    ? [
        `missing: ${missing.join(", ")} (run the catalog script, docs/05 §7.15 step 5; the Program prices are §7.15a step A)`,
      ]
    : [];
  if (wrong.length) {
    findings.push(
      `${wrong.join("; ")} (a price's terms never change: a new price needs a new lookup key, docs/05 §7.15 step 5)`,
    );
  }
  return findings;
}

const missingEvents = (endpoint: CatalogWebhookEndpoint): string[] =>
  endpoint.enabled_events.includes("*")
    ? []
    : HANDLED_EVENTS.filter((event) => !endpoint.enabled_events.includes(event));

/** The finding on the webhook endpoint, or the endpoint that passes. */
function webhookFinding(
  endpoints: readonly CatalogWebhookEndpoint[],
  siteUrl: string,
): { ok: true; id: string } | { ok: false; detail: string } {
  const url = `${new URL(siteUrl).origin}${WEBHOOK_PATH}`;
  const atUrl = endpoints.filter((endpoint) => endpoint.url === url);
  if (atUrl.length === 0) {
    const others = endpoints.map((endpoint) => endpoint.url);
    const seen = others.length ? `; the account has ${others.join(", ")}` : "";
    return {
      ok: false,
      detail: `no webhook endpoint at ${url}${seen} (docs/05 §7.15 step 6)`,
    };
  }
  const enabled = atUrl.filter((endpoint) => endpoint.status === "enabled");
  if (enabled.length === 0) {
    const ids = atUrl.map((endpoint) => endpoint.id).join(", ");
    return {
      ok: false,
      detail: `the webhook endpoint at ${url} (${ids}) is disabled (docs/05 §7.15 step 6)`,
    };
  }
  const best = enabled.reduce((closest, endpoint) =>
    missingEvents(endpoint).length < missingEvents(closest).length ? endpoint : closest,
  );
  const missing = missingEvents(best);
  if (missing.length > 0) {
    return {
      ok: false,
      detail: `the webhook endpoint ${best.id} at ${url} does not receive ${missing.join(", ")} (docs/05 §7.15 step 6)`,
    };
  }
  return { ok: true, id: best.id };
}

/** PASS only when every price is right and an enabled endpoint at the site hears every event. */
export function stripeCatalogCheck(
  reading: StripeCatalogReading,
  siteUrl: string,
  keys: readonly string[] = catalogLookupKeys(),
): CheckResult {
  const prices = priceFindings(reading.prices, keys);
  const webhook = webhookFinding(reading.webhookEndpoints, siteUrl);
  if (!webhook.ok || prices.length > 0) {
    const findings = webhook.ok ? prices : [...prices, webhook.detail];
    return {
      id: STRIPE_CATALOG_ID,
      title: TITLE,
      status: "fail",
      detail: `${reading.mode} mode: ${findings.join("; ")}`,
    };
  }
  return {
    id: STRIPE_CATALOG_ID,
    title: TITLE,
    status: "pass",
    detail: `${reading.mode} mode: all ${keys.length} prices active with their terms; webhook ${webhook.id} receives all ${HANDLED_EVENTS.length} events`,
  };
}
