import { describe, expect, it, vi } from "vitest";
import { CATALOG_PRICES, PROGRAM_PRICE_LOOKUP_KEYS } from "../../../scripts/stripe-catalog-lib.mjs";
import { PRICE_LOOKUP_KEYS } from "../billing/stripeConfig.ts";
import { HANDLED_EVENTS } from "../billing/webhookEvents.ts";
import {
  catalogLookupKeys,
  decideCatalogKey,
  isProductionTarget,
  readStripeCatalog,
  stripeCatalogCheck,
  stripeCatalogLine,
  STRIPE_CATALOG_ID,
  WEBHOOK_PATH,
  type CatalogPrice,
  type CatalogWebhookEndpoint,
  type StripeCatalogClient,
} from "./stripeCatalog.ts";

const SITE = "https://www.learnursing.app";
const WEBHOOK_URL = `${SITE}/api/stripe/webhook`;
const LIVE_KEY = "rk_live_" + "a".repeat(24);
const TEST_KEY = "sk_test_" + "b".repeat(24);

/** A Stripe price exactly as the catalog script makes it. */
function priceFor(want: (typeof CATALOG_PRICES)[number], n: number): CatalogPrice {
  return {
    id: `price_${n}`,
    lookup_key: want.lookupKey,
    active: true,
    unit_amount: want.unitAmount,
    currency: want.currency,
    recurring: want.interval ? { interval: want.interval, interval_count: 1 } : null,
  };
}

const ALL_PRICES: CatalogPrice[] = CATALOG_PRICES.map(priceFor);

const ENDPOINT: CatalogWebhookEndpoint = {
  id: "we_live",
  url: WEBHOOK_URL,
  status: "enabled",
  enabled_events: [...HANDLED_EVENTS],
};

const withPrice = (lookupKey: string, change: Partial<CatalogPrice>): CatalogPrice[] =>
  ALL_PRICES.map((price) => (price.lookup_key === lookupKey ? { ...price, ...change } : price));

describe("catalogLookupKeys", () => {
  it("is every plan key the app asks for plus the three Program keys", () => {
    const keys = catalogLookupKeys();
    const planKeys = Object.values(PRICE_LOOKUP_KEYS).flatMap((cadences) =>
      Object.values(cadences),
    );
    expect(keys).toEqual([...planKeys, ...Object.values(PROGRAM_PRICE_LOOKUP_KEYS)]);
    expect(keys).toHaveLength(9);
    expect(keys).toContain("learn_program_s_v1");
    expect(keys).toContain("learn_program_l_v1");
  });
});

describe("stripeCatalogCheck", () => {
  it("passes when every price is active with its terms and the webhook gets every event", () => {
    const result = stripeCatalogCheck(
      { mode: "live", prices: ALL_PRICES, webhookEndpoints: [ENDPOINT] },
      SITE,
    );
    expect(result.id).toBe(STRIPE_CATALOG_ID);
    expect(result.status).toBe("pass");
    expect(result.detail).toContain("live mode");
    expect(result.detail).toContain("all 9 prices");
    expect(result.detail).toContain("we_live");
  });

  it("accepts an endpoint that receives every event (*)", () => {
    const result = stripeCatalogCheck(
      {
        mode: "live",
        prices: ALL_PRICES,
        webhookEndpoints: [{ ...ENDPOINT, enabled_events: ["*"] }],
      },
      SITE,
    );
    expect(result.status).toBe("pass");
  });

  it("fails naming a missing price key", () => {
    const result = stripeCatalogCheck(
      {
        mode: "live",
        prices: ALL_PRICES.filter((price) => price.lookup_key !== "learn_program_m_v1"),
        webhookEndpoints: [ENDPOINT],
      },
      SITE,
    );
    expect(result.status).toBe("fail");
    expect(result.detail).toContain("missing: learn_program_m_v1");
    expect(result.detail).toContain("§7.15a step A");
  });

  it("fails naming an inactive price", () => {
    const result = stripeCatalogCheck(
      {
        mode: "live",
        prices: withPrice("learn_team_annual_v1", { active: false }),
        webhookEndpoints: [ENDPOINT],
      },
      SITE,
    );
    expect(result.status).toBe("fail");
    expect(result.detail).toContain("learn_team_annual_v1: it is archived");
  });

  it("fails naming a price with the wrong amount, currency or interval", () => {
    const prices = withPrice("learn_monthly_v1", { unit_amount: 4999 }).map((price) =>
      price.lookup_key === "learn_individual_annual_v1"
        ? { ...price, currency: "eur", recurring: { interval: "month", interval_count: 1 } }
        : price,
    );
    const result = stripeCatalogCheck({ mode: "live", prices, webhookEndpoints: [ENDPOINT] }, SITE);
    expect(result.status).toBe("fail");
    expect(result.detail).toContain("learn_monthly_v1: unit_amount is 4999, not 3999");
    expect(result.detail).toContain("learn_individual_annual_v1: currency is eur, not usd");
    expect(result.detail).toContain("interval is month, not year");
  });

  it("fails naming each webhook event the endpoint does not receive", () => {
    const result = stripeCatalogCheck(
      {
        mode: "live",
        prices: ALL_PRICES,
        webhookEndpoints: [
          {
            ...ENDPOINT,
            enabled_events: HANDLED_EVENTS.filter(
              (event) =>
                event !== "checkout.session.completed" && event !== "customer.subscription.deleted",
            ),
          },
        ],
      },
      SITE,
    );
    expect(result.status).toBe("fail");
    expect(result.detail).toContain(
      "does not receive checkout.session.completed, customer.subscription.deleted",
    );
    expect(result.detail).toContain("§7.15 step 6");
  });

  it("judges the endpoint at the site's own webhook URL, the closest one if there are several", () => {
    const result = stripeCatalogCheck(
      {
        mode: "live",
        prices: ALL_PRICES,
        webhookEndpoints: [
          { ...ENDPOINT, id: "we_old", enabled_events: ["checkout.session.completed"] },
          { ...ENDPOINT, id: "we_other", url: "https://learnursing.app/api/stripe/webhook" },
          { ...ENDPOINT, id: "we_new", enabled_events: HANDLED_EVENTS.slice(1) },
        ],
      },
      SITE,
    );
    expect(result.status).toBe("fail");
    expect(result.detail).toContain("we_new");
    expect(result.detail).toContain("does not receive checkout.session.completed");
    expect(result.detail).not.toContain("we_old");
  });

  it("fails when no endpoint points at the site, naming the URL it wants", () => {
    const result = stripeCatalogCheck(
      {
        mode: "live",
        prices: ALL_PRICES,
        webhookEndpoints: [{ ...ENDPOINT, url: "https://learnursing.app/api/stripe/webhook" }],
      },
      SITE,
    );
    expect(result.status).toBe("fail");
    expect(result.detail).toContain(`no webhook endpoint at ${WEBHOOK_URL}`);
    expect(result.detail).toContain("https://learnursing.app/api/stripe/webhook");
  });

  it("fails when the only endpoint at the site is disabled", () => {
    const result = stripeCatalogCheck(
      {
        mode: "live",
        prices: ALL_PRICES,
        webhookEndpoints: [{ ...ENDPOINT, status: "disabled" }],
      },
      SITE,
    );
    expect(result.status).toBe("fail");
    expect(result.detail).toContain("we_live");
    expect(result.detail).toContain("disabled");
  });

  it("fails for a key the catalog script does not know, rather than passing it unchecked", () => {
    const result = stripeCatalogCheck(
      { mode: "live", prices: ALL_PRICES, webhookEndpoints: [ENDPOINT] },
      SITE,
      [...catalogLookupKeys(), "learn_unknown_v1"],
    );
    expect(result.status).toBe("fail");
    expect(result.detail).toContain("learn_unknown_v1: not in scripts/stripe-catalog-lib.mjs");
  });

  it("uses the app's webhook route", () => {
    expect(WEBHOOK_PATH).toBe("/api/stripe/webhook");
  });
});

describe("isProductionTarget", () => {
  it("is the production site, with or without www, or the production project", () => {
    expect(isProductionTarget("https://www.learnursing.app", "abcdefghijklmnopqrst")).toBe(true);
    expect(isProductionTarget("https://learnursing.app", "local")).toBe(true);
    expect(
      isProductionTarget(
        "https://learn-tanner-nielsons-projects.vercel.app",
        "xptnbfrrqpzsdhuxilcr",
      ),
    ).toBe(true);
  });

  it("is not staging, a preview or the local stack", () => {
    expect(isProductionTarget("https://staging.learnursing.app", "vauokqoyvewtzubqajgh")).toBe(
      false,
    );
    expect(isProductionTarget("http://127.0.0.1:3000", "local")).toBe(false);
  });
});

describe("decideCatalogKey", () => {
  it("is manual without a key", () => {
    expect(decideCatalogKey(undefined, true)).toEqual({ kind: "manual" });
    expect(decideCatalogKey("  ", false)).toEqual({ kind: "manual" });
  });

  it("runs with a live key against production and a test key elsewhere", () => {
    expect(decideCatalogKey(` ${LIVE_KEY} `, true)).toEqual({
      kind: "run",
      key: LIVE_KEY,
      mode: "live",
    });
    expect(decideCatalogKey(TEST_KEY, false)).toEqual({ kind: "run", key: TEST_KEY, mode: "test" });
  });

  it("refuses a test key against production, without echoing it", () => {
    const decision = decideCatalogKey(TEST_KEY, true);
    expect(decision.kind).toBe("refused");
    if (decision.kind !== "refused") return;
    expect(decision.reason).toContain("test key");
    expect(decision.reason).not.toContain(TEST_KEY);
  });

  it("refuses a live key against anything but production", () => {
    const decision = decideCatalogKey(LIVE_KEY, false);
    expect(decision.kind).toBe("refused");
    if (decision.kind !== "refused") return;
    expect(decision.reason).toContain("live key");
    expect(decision.reason).not.toContain(LIVE_KEY);
  });

  it("refuses a value that is not a secret or restricted key", () => {
    const decision = decideCatalogKey("pk_live_abc", true);
    expect(decision.kind).toBe("refused");
    if (decision.kind !== "refused") return;
    expect(decision.reason).not.toContain("pk_live_abc");
  });
});

describe("stripeCatalogLine", () => {
  it("is MANUAL with the docs/05 steps without a key", () => {
    const result = stripeCatalogLine({ kind: "manual" });
    expect(result.id).toBe(STRIPE_CATALOG_ID);
    expect(result.status).toBe("manual");
    expect(result.detail).toContain("§7.15 steps 5-6");
    expect(result.detail).toContain("STRIPE_SECRET_KEY");
  });

  it("is FAIL with the reason for a refused key", () => {
    const result = stripeCatalogLine({ kind: "refused", reason: "a test key" });
    expect(result.status).toBe("fail");
    expect(result.detail).toContain("a test key");
  });
});

describe("readStripeCatalog", () => {
  function fakeClient(endpointPages: CatalogWebhookEndpoint[][]): StripeCatalogClient {
    let page = 0;
    return {
      prices: { list: vi.fn(async () => ({ data: ALL_PRICES, has_more: false })) },
      webhookEndpoints: {
        list: vi.fn(async () => {
          const data = endpointPages[page] ?? [];
          page += 1;
          return { data, has_more: page < endpointPages.length };
        }),
      },
    };
  }

  it("lists the prices by lookup key and every webhook endpoint, reading only", async () => {
    const second = { ...ENDPOINT, id: "we_2" };
    const client = fakeClient([[ENDPOINT], [second]]);
    const reading = await readStripeCatalog(client, "live");
    expect(client.prices.list).toHaveBeenCalledWith({
      lookup_keys: catalogLookupKeys(),
      limit: 10,
    });
    expect(client.webhookEndpoints.list).toHaveBeenCalledTimes(2);
    expect(client.webhookEndpoints.list).toHaveBeenLastCalledWith({
      limit: 100,
      starting_after: "we_live",
    });
    expect(reading).toEqual({
      mode: "live",
      prices: ALL_PRICES,
      webhookEndpoints: [ENDPOINT, second],
    });
    expect(Object.keys(client)).toEqual(["prices", "webhookEndpoints"]);
  });
});
