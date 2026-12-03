import { describe, expect, it, vi } from "vitest";
import { redact, runGoLiveCheck, type GoLiveDeps, type GoLiveOptions } from "./run.ts";
import {
  CRON_JOB_SQL,
  CRON_PRESENT_SQL,
  MIGRATIONS_SQL,
  SESSION_STATE_SQL,
  SWEEP_JOB_SQL,
  VAULT_NAMES_SQL,
  type Query,
} from "./sources.ts";
import { REQUIRED_ENV } from "./envVars.ts";
import { exitCode, formatReport } from "./report.ts";
import { CATALOG_PRICES } from "../../../scripts/stripe-catalog-lib.mjs";
import { HANDLED_EVENTS } from "../billing/webhookEvents.ts";
import type { StripeCatalogClient } from "./stripeCatalog.ts";

const REF = "abcdefghijklmnopqrst";
const OPTIONS: GoLiveOptions = {
  siteUrl: "https://site.example",
  expectedProject: REF,
  supabaseUrl: `https://${REF}.supabase.co`,
  publishableKey: "sb_publishable_x",
  healthToken: "t".repeat(64),
  repoMigrations: ["20260913000000", "20260914000000"],
  authConfig: null,
  stripeKey: null,
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

const READY_DB = new Map<string, Record<string, unknown>[]>([
  [MIGRATIONS_SQL, [{ version: "20260913000000" }, { version: "20260914000000" }]],
  [
    SESSION_STATE_SQL,
    [{ table_exists: true, anon_usage: true, anon_select: true, rls: true, open_policy: false }],
  ],
  [CRON_PRESENT_SQL, [{ has_cron: true }]],
  [CRON_JOB_SQL, [{ job_count: 1, job_active: true }]],
  [VAULT_NAMES_SQL, [{ vault_names: 2 }]],
  [SWEEP_JOB_SQL, [{ job_count: 1, job_active: true }]],
]);

const readyQuery: Query = async (sql) => READY_DB.get(sql) ?? [];

function readyFetch(): GoLiveDeps["fetch"] {
  return async (input) => {
    if (input.includes("/rest/v1/")) {
      return json(
        {
          code: "PGRST106",
          hint: "Only the following schemas are exposed: public, graphql_public",
        },
        406,
      );
    }
    const env = Object.fromEntries(REQUIRED_ENV.map(({ name }) => [name, true]));
    return json({
      supabase: "ok",
      project: REF,
      version: "0123456789ab",
      ready: true,
      env,
      demoAccount: false,
      signUpCaptcha: "on",
    });
  };
}

const NOW = new Date("2026-09-25T12:00:00Z");

function readyGh(): GoLiveDeps["gh"] {
  return vi
    .fn()
    .mockResolvedValueOnce('[{"databaseId":7,"createdAt":"2026-09-25T09:17:00Z"}]')
    .mockResolvedValueOnce('["db-backup-2026-09-25T0917Z"]');
}

const deps = (overrides: Partial<GoLiveDeps> = {}): GoLiveDeps => ({
  query: readyQuery,
  fetch: readyFetch(),
  gh: readyGh(),
  now: () => NOW,
  stripe: () => {
    throw new Error("no Stripe client without a key");
  },
  ...overrides,
});

const statusById = (results: Awaited<ReturnType<typeof runGoLiveCheck>>) =>
  Object.fromEntries(results.map((result) => [result.id, result.status]));

describe("runGoLiveCheck", () => {
  it("passes every automated line on a ready production, then lists the manual steps", async () => {
    const results = await runGoLiveCheck(OPTIONS, deps());
    expect(statusById(results)).toEqual({
      migrations: "pass",
      schemas: "pass",
      "anon-state": "pass",
      site: "pass",
      env: "pass",
      demo: "pass",
      captcha: "pass",
      stripe: "manual",
      "stripe-catalog": "manual",
      cron: "pass",
      "rate-limit-sweep": "pass",
      backup: "pass",
      realtime: "manual",
      smtp: "manual",
      "auth-urls": "manual",
      "auth-signup": "manual",
      "auth-password": "manual",
      "auth-anonymous": "manual",
    });
    expect(exitCode(results)).toBe(0);
  });

  it("turns a database that cannot be reached into failing lines, not a crash", async () => {
    const query: Query = async () => {
      throw new Error("Unauthorized: token sbp_0123456789abcdef is invalid");
    };
    const results = await runGoLiveCheck(OPTIONS, deps({ query }));
    const byId = Object.fromEntries(results.map((result) => [result.id, result]));
    expect(byId.migrations.status).toBe("fail");
    expect(byId["anon-state"].status).toBe("fail");
    expect(byId.cron.status).toBe("fail");
    expect(byId["rate-limit-sweep"].status).toBe("fail");
    expect(byId.migrations.detail).toContain("[redacted]");
    expect(byId.migrations.detail).not.toContain("sbp_0123");
    expect(exitCode(results)).toBe(1);
  });

  it("fails the sweep line when pg_cron is on but the sweep job is missing", async () => {
    const db = new Map([...READY_DB, [SWEEP_JOB_SQL, [{ job_count: 0, job_active: false }]]]);
    const results = await runGoLiveCheck(
      OPTIONS,
      deps({ query: async (sql) => db.get(sql) ?? [] }),
    );
    const sweep = results.find((result) => result.id === "rate-limit-sweep");
    expect(sweep?.status).toBe("fail");
    expect(sweep?.detail).toContain("select private.schedule_rate_limit_sweep()");
    expect(statusById(results).cron).toBe("pass");
  });

  it("marks the backup line manual when gh cannot answer", async () => {
    const gh = async () => {
      throw new Error("gh: To get started with GitHub CLI, please run: gh auth login");
    };
    const results = await runGoLiveCheck(OPTIONS, deps({ gh }));
    const backup = results.find((result) => result.id === "backup");
    expect(backup?.status).toBe("manual");
    expect(backup?.detail).toContain("gh auth login");
  });

  it("marks the schemas line manual without a publishable key, sending no probe", async () => {
    const fetchImpl = vi.fn(readyFetch());
    const results = await runGoLiveCheck(
      { ...OPTIONS, publishableKey: null },
      deps({ fetch: fetchImpl }),
    );
    expect(statusById(results).schemas).toBe("manual");
    expect(fetchImpl.mock.calls.some(([url]) => String(url).includes("/rest/v1/"))).toBe(false);
  });

  it("fails the site lines when the site cannot be reached", async () => {
    const fetchImpl: GoLiveDeps["fetch"] = async (input) => {
      if (input.includes("/api/health")) throw new Error("fetch failed");
      return readyFetch()(input);
    };
    const results = await runGoLiveCheck(OPTIONS, deps({ fetch: fetchImpl }));
    const statuses = statusById(results);
    expect([statuses.site, statuses.env, statuses.demo, statuses.captcha]).toEqual([
      "fail",
      "fail",
      "fail",
      "fail",
    ]);
    expect(results.find((result) => result.id === "site")?.detail).toContain("fetch failed");
  });

  it("reports the local stack's expected failures", async () => {
    const localDb = new Map<string, Record<string, unknown>[]>([
      ...READY_DB,
      [
        SESSION_STATE_SQL,
        [{ table_exists: true, anon_usage: true, anon_select: true, rls: true, open_policy: true }],
      ],
      [CRON_PRESENT_SQL, [{ has_cron: false }]],
      [VAULT_NAMES_SQL, [{ vault_names: 0 }]],
    ]);
    const env = Object.fromEntries(
      REQUIRED_ENV.map(({ name }) => [name, !/RESEND|EMAIL/.test(name)]),
    );
    const fetchImpl: GoLiveDeps["fetch"] = async (input) =>
      input.includes("/rest/v1/")
        ? readyFetch()(input)
        : json({
            supabase: "ok",
            project: "local",
            version: "local",
            ready: false,
            env,
            demoAccount: true,
            signUpCaptcha: "skipped",
          });
    const results = await runGoLiveCheck(
      { ...OPTIONS, expectedProject: "local" },
      deps({ query: async (sql) => localDb.get(sql) ?? [], fetch: fetchImpl }),
    );
    const byId = Object.fromEntries(results.map((result) => [result.id, result]));
    expect(byId.env.detail).toContain("RESEND_API_KEY");
    expect(byId.env.detail).toContain("EMAIL_FROM");
    expect(byId.demo.status).toBe("fail");
    // Off production the CAPTCHA is skipped, so nothing refuses sign-up there.
    expect(byId.captcha.status).toBe("pass");
    expect(byId["anon-state"].status).toBe("fail");
    expect(byId.cron.status).toBe("fail");
    expect(byId["rate-limit-sweep"].status).toBe("fail");
    expect(byId["rate-limit-sweep"].detail).toContain("pg_cron is not enabled");
    expect(formatReport(results)).toContain("Not ready");
  });

  it("fails the run while production lacks the Turnstile keys (#359)", async () => {
    const site = readyFetch();
    const fetchImpl: GoLiveDeps["fetch"] = async (input) => {
      const response = await site(input);
      if (!input.includes("/api/health")) return response;
      return json({ ...(await response.json()), ready: false, signUpCaptcha: "missing" });
    };
    const results = await runGoLiveCheck(OPTIONS, deps({ fetch: fetchImpl }));
    expect(statusById(results).captcha).toBe("fail");
    expect(exitCode(results)).toBe(1);
  });

  it("lists the Turnstile keys as manual without the health token (#359)", async () => {
    const results = await runGoLiveCheck({ ...OPTIONS, healthToken: null }, deps());
    expect(statusById(results).captcha).toBe("manual");
    expect(results.filter((result) => result.id === "captcha")).toHaveLength(1);
  });
});

describe("redact", () => {
  it.each([
    "sb_secret_abcdef123",
    "sb_publishable_abc",
    "sbp_abc123",
    "re_ABCDEFGHijkl",
    "eyJhbGciOi.eyJyb2xlIjoi.c2lnbmF0dXJl",
    "postgresql://postgres:hunter2@db.example:5432/postgres",
    "Bearer abc.def",
    "password=hunter2",
  ])("masks %s", (secret) => {
    expect(redact(new Error(`failed near ${secret} here`))).not.toContain(secret);
  });

  it("keeps only the first non-empty line, and shortens a long one", () => {
    expect(redact(new Error("\nfirst\nsecond"))).toBe("first");
    expect(redact("x".repeat(500))).toHaveLength(203);
  });
});

describe("formatReport", () => {
  it("prints each line with its label and a summary", () => {
    const text = formatReport([
      { id: "a", title: "A", status: "pass", detail: "ok" },
      { id: "b", title: "B", status: "manual", detail: "do it" },
    ]);
    expect(text).toContain("PASS    A\n        ok");
    expect(text).toContain("MANUAL  B");
    expect(text).toContain("1 pass, 0 fail, 1 manual");
    expect(text).toContain("Every automated check passes");
  });
});

describe("runGoLiveCheck with a Management API token (#307)", () => {
  const withToken = { ...OPTIONS, authConfig: { ref: REF, token: "sbp_" + "x".repeat(40) } };
  const readyAuth = {
    site_url: OPTIONS.siteUrl,
    uri_allow_list: `${OPTIONS.siteUrl}/**`,
    mailer_templates_magic_link_content:
      '<a href="{{ .RedirectTo }}&token_hash={{ .TokenHash }}&type=email">x</a>{{ .Token }}',
    mailer_otp_length: 6,
    disable_signup: true,
    password_min_length: 8,
    external_anonymous_users_enabled: false,
  };

  function fetchWithAuth(auth: unknown, status = 200): GoLiveDeps["fetch"] {
    const site = readyFetch();
    return async (input, init) =>
      input.startsWith("https://api.supabase.com/") ? json(auth, status) : site(input, init);
  }

  it("checks the Auth URLs and the template instead of listing them as manual", async () => {
    const results = await runGoLiveCheck(withToken, deps({ fetch: fetchWithAuth(readyAuth) }));
    const status = statusById(results);
    expect(status["auth-urls"]).toBe("pass");
    expect(status["auth-template"]).toBe("pass");
    expect(results.filter((result) => result.id === "auth-urls")).toHaveLength(1);
    expect(exitCode(results)).toBe(0);
  });

  it("checks public sign-up and the password length instead of listing them as manual (#359)", async () => {
    const results = await runGoLiveCheck(withToken, deps({ fetch: fetchWithAuth(readyAuth) }));
    const status = statusById(results);
    expect(status["auth-signup"]).toBe("pass");
    expect(status["auth-password"]).toBe("pass");
    expect(results.filter((result) => result.id === "auth-signup")).toHaveLength(1);
    expect(results.filter((result) => result.id === "auth-password")).toHaveLength(1);
  });

  it("fails the run while public sign-up is on or passwords may be under 8 characters (#359)", async () => {
    const open = await runGoLiveCheck(
      withToken,
      deps({ fetch: fetchWithAuth({ ...readyAuth, disable_signup: false }) }),
    );
    expect(statusById(open)["auth-signup"]).toBe("fail");
    expect(exitCode(open)).not.toBe(0);
    const short = await runGoLiveCheck(
      withToken,
      deps({ fetch: fetchWithAuth({ ...readyAuth, password_min_length: 6 }) }),
    );
    expect(statusById(short)["auth-password"]).toBe("fail");
    expect(exitCode(short)).not.toBe(0);
  });

  it("lists both as manual without a token (#359)", async () => {
    const status = statusById(await runGoLiveCheck(OPTIONS, deps()));
    expect(status["auth-signup"]).toBe("manual");
    expect(status["auth-password"]).toBe("manual");
  });

  it("checks anonymous sign-ins with a token, and lists them as manual without one", async () => {
    const off = await runGoLiveCheck(withToken, deps({ fetch: fetchWithAuth(readyAuth) }));
    expect(statusById(off)["auth-anonymous"]).toBe("pass");
    expect(off.filter((result) => result.id === "auth-anonymous")).toHaveLength(1);
    const on = await runGoLiveCheck(
      withToken,
      deps({ fetch: fetchWithAuth({ ...readyAuth, external_anonymous_users_enabled: true }) }),
    );
    expect(statusById(on)["auth-anonymous"]).toBe("fail");
    expect(exitCode(on)).not.toBe(0);
    const manual = (await runGoLiveCheck(OPTIONS, deps())).find(
      (result) => result.id === "auth-anonymous",
    );
    expect(manual?.status).toBe("manual");
    expect(manual?.detail).toContain("SUPABASE_ACCESS_TOKEN");
  });

  it("fails the #304 configuration: an allow-list that does not admit the site", async () => {
    const results = await runGoLiveCheck(
      withToken,
      deps({ fetch: fetchWithAuth({ ...readyAuth, uri_allow_list: "https://old.example/**" }) }),
    );
    expect(statusById(results)["auth-urls"]).toBe("fail");
    expect(exitCode(results)).not.toBe(0);
  });

  it("fails both lines, without printing the token, when the API refuses it", async () => {
    const results = await runGoLiveCheck(withToken, deps({ fetch: fetchWithAuth({}, 401) }));
    const status = statusById(results);
    expect(status["auth-urls"]).toBe("fail");
    expect(status["auth-template"]).toBe("fail");
    expect(status["auth-signup"]).toBe("fail");
    expect(status["auth-password"]).toBe("fail");
    expect(status["auth-anonymous"]).toBe("fail");
    expect(formatReport(results)).not.toContain(withToken.authConfig.token);
  });
});

describe("runGoLiveCheck with STRIPE_SECRET_KEY (#669)", () => {
  const LIVE_KEY = "rk_live_" + "k".repeat(24);
  const PROD = { ...OPTIONS, siteUrl: "https://www.learnursing.app" };

  function liveCatalog(): StripeCatalogClient {
    const prices = CATALOG_PRICES.map((want, n) => ({
      id: `price_${n}`,
      lookup_key: want.lookupKey,
      active: true,
      unit_amount: want.unitAmount,
      currency: want.currency,
      recurring: want.interval ? { interval: want.interval, interval_count: 1 } : null,
    }));
    const endpoint = {
      id: "we_1",
      url: "https://www.learnursing.app/api/stripe/webhook",
      status: "enabled",
      enabled_events: [...HANDLED_EVENTS],
    };
    return {
      prices: { list: vi.fn(async () => ({ data: prices, has_more: false })) },
      webhookEndpoints: { list: vi.fn(async () => ({ data: [endpoint], has_more: false })) },
    };
  }

  it("checks the live catalog beside the stripe line instead of listing it as manual", async () => {
    const stripe = vi.fn(liveCatalog);
    const results = await runGoLiveCheck({ ...PROD, stripeKey: LIVE_KEY }, deps({ stripe }));
    const ids = results.map((result) => result.id);
    expect(ids.indexOf("stripe-catalog")).toBe(ids.indexOf("stripe") + 1);
    expect(statusById(results)["stripe-catalog"]).toBe("pass");
    expect(stripe).toHaveBeenCalledWith(LIVE_KEY);
    expect(formatReport(results)).not.toContain(LIVE_KEY);
  });

  it("is manual without a key, and never builds a client", async () => {
    const stripe = vi.fn(liveCatalog);
    const results = await runGoLiveCheck(PROD, deps({ stripe }));
    const line = results.find((result) => result.id === "stripe-catalog");
    expect(line?.status).toBe("manual");
    expect(stripe).not.toHaveBeenCalled();
  });

  it("refuses a test key against production without calling Stripe", async () => {
    const stripe = vi.fn(liveCatalog);
    const testKey = "sk_test_" + "t".repeat(24);
    const results = await runGoLiveCheck({ ...PROD, stripeKey: testKey }, deps({ stripe }));
    const line = results.find((result) => result.id === "stripe-catalog");
    expect(line?.status).toBe("fail");
    expect(line?.detail).toContain("test key");
    expect(stripe).not.toHaveBeenCalled();
    expect(formatReport(results)).not.toContain(testKey);
  });

  it("fails, masking any key, when Stripe refuses the read", async () => {
    const stripe = () => ({
      prices: {
        list: async () => {
          throw new Error(`Invalid API Key provided: ${LIVE_KEY}`);
        },
      },
      webhookEndpoints: { list: async () => ({ data: [], has_more: false }) },
    });
    const results = await runGoLiveCheck({ ...PROD, stripeKey: LIVE_KEY }, deps({ stripe }));
    const line = results.find((result) => result.id === "stripe-catalog");
    expect(line?.status).toBe("fail");
    expect(line?.detail).toContain("[redacted]");
    expect(formatReport(results)).not.toContain(LIVE_KEY);
  });
});
