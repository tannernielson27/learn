import { describe, expect, it } from "vitest";
import {
  backupCheck,
  exposedSchemasCheck,
  healthChecks,
  MANUAL_STEPS,
  migrationsCheck,
  parseExposedSchemas,
  reminderJobCheck,
  sessionStateCheck,
  sweepJobCheck,
  type HealthReading,
} from "./checks.ts";
import { REQUIRED_ENV, type DetailedHealth, type PublicHealth } from "./envVars.ts";
import { PRICE_LOOKUP_KEYS } from "../billing/stripeConfig.ts";

const REF = "abcdefghijklmnopqrst";

describe("migrationsCheck", () => {
  it("passes when the applied list is exactly the repo's", () => {
    expect(migrationsCheck(["1", "2"], ["1", "2"])).toMatchObject({ status: "pass" });
  });

  it("fails naming what is not applied and what the repo lacks", () => {
    const result = migrationsCheck(["1", "2", "3"], ["1", "9"]);
    expect(result.status).toBe("fail");
    expect(result.detail).toContain("not applied: 2, 3");
    expect(result.detail).toContain("applied but not in the repo: 9");
  });

  it("shortens a long list", () => {
    const repo = ["1", "2", "3", "4", "5", "6", "7"];
    expect(migrationsCheck(repo, []).detail).toContain("1, 2, 3, 4, 5 and 2 more");
  });

  it("fails when the repo list is empty, rather than passing vacuously", () => {
    expect(migrationsCheck([], []).status).toBe("fail");
  });
});

describe("parseExposedSchemas", () => {
  it("reads the hint PostgREST 12+ gives", () => {
    const body = {
      code: "PGRST106",
      hint: "Only the following schemas are exposed: public, graphql_public",
      message: "Invalid schema: golive_probe",
    };
    expect(parseExposedSchemas(body)).toEqual(["public", "graphql_public"]);
  });

  it("reads the message older versions give", () => {
    const body = {
      code: "PGRST106",
      hint: null,
      message: "The schema must be one of the following: public, live",
    };
    expect(parseExposedSchemas(body)).toEqual(["public", "live"]);
  });

  it("returns null for anything else", () => {
    expect(parseExposedSchemas(null)).toBeNull();
    expect(parseExposedSchemas("x")).toBeNull();
    expect(parseExposedSchemas({ code: "PGRST000" })).toBeNull();
    expect(parseExposedSchemas({ code: "PGRST106", hint: "no list" })).toBeNull();
  });
});

describe("exposedSchemasCheck", () => {
  it("passes with public and graphql_public only", () => {
    expect(exposedSchemasCheck(["public", "graphql_public"]).status).toBe("pass");
  });

  it("fails naming live or private when exposed", () => {
    const result = exposedSchemasCheck(["public", "live", "private"]);
    expect(result.status).toBe("fail");
    expect(result.detail).toContain("live, private");
  });

  it("fails when the list could not be read", () => {
    expect(exposedSchemasCheck(null).status).toBe("fail");
  });
});

describe("sessionStateCheck", () => {
  const open = {
    table_exists: true,
    anon_usage: true,
    anon_select: true,
    rls: true,
    open_policy: true,
  };

  it("fails while the open policy applies to anon (#178 not yet applied)", () => {
    const result = sessionStateCheck(open);
    expect(result.status).toBe("fail");
    expect(result.detail).toContain("#178");
  });

  it("fails when row level security is off", () => {
    expect(sessionStateCheck({ ...open, rls: false, open_policy: false }).status).toBe("fail");
  });

  it("passes once only narrow policies remain", () => {
    expect(sessionStateCheck({ ...open, open_policy: false }).status).toBe("pass");
  });

  it("passes when anon has no grant or no schema usage, or the table is gone", () => {
    expect(sessionStateCheck({ ...open, anon_select: false }).status).toBe("pass");
    expect(sessionStateCheck({ ...open, anon_usage: false }).status).toBe("pass");
    expect(sessionStateCheck({ ...open, table_exists: false }).status).toBe("pass");
  });
});

describe("reminderJobCheck", () => {
  const good = { has_cron: true, job_count: 1, job_active: true, vault_names: 2 };

  it("passes with the job active and both Vault names present", () => {
    expect(reminderJobCheck(good).status).toBe("pass");
  });

  it.each([
    [{ ...good, has_cron: false }, "pg_cron is not enabled"],
    [{ ...good, job_count: 0 }, "no job by that name"],
    [{ ...good, job_active: false }, "inactive"],
    [{ ...good, vault_names: 1 }, "Vault lacks"],
  ])("fails: %o", (row, text) => {
    const result = reminderJobCheck(row);
    expect(result.status).toBe("fail");
    expect(result.detail).toContain(text);
  });
});

describe("sweepJobCheck", () => {
  const good = { has_cron: true, job_count: 1, job_active: true };

  it("passes with exactly one active sweep job", () => {
    const result = sweepJobCheck(good);
    expect(result).toMatchObject({ id: "rate-limit-sweep", status: "pass" });
    expect(result.title).toContain("learn-rate-limit-sweep");
  });

  it("fails with pg_cron off, naming the §7.8 steps that fix it", () => {
    const result = sweepJobCheck({ has_cron: false, job_count: 0, job_active: false });
    expect(result.status).toBe("fail");
    expect(result.detail).toContain("pg_cron is not enabled");
    expect(result.detail).toContain("§7.8 step 3");
    expect(result.detail).toContain("select private.schedule_rate_limit_sweep()");
  });

  it("fails with pg_cron on but no job, naming the call that schedules it", () => {
    const result = sweepJobCheck({ ...good, job_count: 0, job_active: false });
    expect(result.status).toBe("fail");
    expect(result.detail).toContain("no job by that name");
    expect(result.detail).toContain("select private.schedule_rate_limit_sweep()");
  });

  it.each([
    [{ ...good, job_active: false }, "inactive"],
    [{ ...good, job_count: 2 }, "2 jobs by that name"],
  ])("fails: %o", (row, text) => {
    const result = sweepJobCheck(row);
    expect(result.status).toBe("fail");
    expect(result.detail).toContain(text);
  });
});

describe("backupCheck", () => {
  const now = new Date("2026-09-25T12:00:00Z");

  it("passes with a backup artifact from the last 26 hours", () => {
    const run = { createdAt: "2026-09-25T09:17:00Z", artifacts: ["db-backup-2026-09-25T0917Z"] };
    expect(backupCheck(run, now).status).toBe("pass");
  });

  it("fails with no successful run", () => {
    expect(backupCheck(null, now).status).toBe("fail");
  });

  it("fails when the newest success is older than 26 hours", () => {
    const run = { createdAt: "2026-09-24T09:00:00Z", artifacts: ["db-backup-x"] };
    expect(backupCheck(run, now).status).toBe("fail");
  });

  it("fails on an unreadable date", () => {
    expect(backupCheck({ createdAt: "soon", artifacts: ["db-backup-x"] }, now).status).toBe("fail");
  });

  it("fails on a green run that uploaded nothing (secrets unset)", () => {
    const run = { createdAt: "2026-09-25T09:17:00Z", artifacts: [] };
    const result = backupCheck(run, now);
    expect(result.status).toBe("fail");
    expect(result.detail).toContain("BACKUP_AGE_RECIPIENT");
  });
});

const publicBody = (overrides: Partial<PublicHealth> = {}): PublicHealth => ({
  supabase: "ok",
  project: REF,
  version: "0123456789ab",
  ready: true,
  ...overrides,
});

const allEnv = Object.fromEntries(
  REQUIRED_ENV.map(({ name }) => [name, true]),
) as DetailedHealth["env"];

const detailed = (overrides: Partial<DetailedHealth> = {}): HealthReading => ({
  kind: "detailed",
  body: { ...publicBody(), env: allEnv, demoAccount: false, signUpCaptcha: "on", ...overrides },
});

const byId = (reading: HealthReading, project = REF) =>
  Object.fromEntries(healthChecks(reading, project).map((result) => [result.id, result]));

describe("healthChecks", () => {
  it("passes every line on a ready site with the detailed view", () => {
    const lines = byId(detailed());
    expect(lines.site.status).toBe("pass");
    expect(lines.site.detail).toContain("0123456789ab");
    expect(lines.env.status).toBe("pass");
    expect(lines.demo.status).toBe("pass");
  });

  it("names each missing variable with the step that sets it", () => {
    const env = { ...allEnv, RESEND_API_KEY: false, CRON_SECRET: false };
    const lines = byId(detailed({ env, ready: false }));
    expect(lines.env.status).toBe("fail");
    expect(lines.env.detail).toContain("RESEND_API_KEY (§7.7 step 6)");
    expect(lines.env.detail).toContain("CRON_SECRET (§7.8 step 2)");
  });

  it("treats a variable the site did not report as missing", () => {
    const env = { ...allEnv } as Partial<DetailedHealth["env"]>;
    delete env.CRON_SECRET;
    const lines = byId(detailed({ env: env as DetailedHealth["env"] }));
    expect(lines.env.detail).toContain("CRON_SECRET");
  });

  it("fails the demo line while the demo account is on", () => {
    const lines = byId(detailed({ demoAccount: true }));
    expect(lines.demo.status).toBe("fail");
    expect(lines.demo.detail).toContain("DEMO_ACCOUNT_EMAIL");
  });

  it("fails the site line when Supabase is unreachable or it is another project", () => {
    expect(byId(detailed({ supabase: "unreachable" })).site.status).toBe("fail");
    const other = byId(detailed(), "zzzzzzzzzzzzzzzzzzzz").site;
    expect(other.status).toBe("fail");
    expect(other.detail).toContain(`uses ${REF}`);
  });

  it("with the public view, trusts ready for both lines", () => {
    const lines = byId({ kind: "public", body: publicBody(), tokenRefused: false });
    expect(lines.env.status).toBe("pass");
    expect(lines.demo.status).toBe("pass");
  });

  it("with the public view and not ready, fails env and asks for the token for demo", () => {
    const lines = byId({ kind: "public", body: publicBody({ ready: false }), tokenRefused: false });
    expect(lines.env.status).toBe("fail");
    expect(lines.env.detail).toContain("GOLIVE_HEALTH_TOKEN");
    expect(lines.demo.status).toBe("manual");
  });

  it("says so when the site refused the token", () => {
    const lines = byId({ kind: "public", body: publicBody({ ready: false }), tokenRefused: true });
    expect(lines.env.detail).toContain("refused");
  });

  it("fails the four required lines when health could not be read; billing's stays manual", () => {
    const lines = healthChecks({ kind: "unreadable", reason: "HTTP 500" }, REF);
    expect(lines.map((l) => l.id)).toEqual(["site", "env", "demo", "captcha", "stripe"]);
    expect(lines.map((l) => l.status)).toEqual(["fail", "fail", "fail", "fail", "manual"]);
    expect(lines[0].detail).toContain("HTTP 500");
  });
});

describe("healthChecks: the sign-up CAPTCHA's Turnstile keys (#359)", () => {
  it("prints the line after the demo account's, with the same title whatever it found", () => {
    const ids = healthChecks(detailed(), REF).map((l) => l.id);
    expect(ids).toEqual(["site", "env", "demo", "captcha", "stripe"]);
    const readings: HealthReading[] = [
      detailed(),
      detailed({ signUpCaptcha: "missing" }),
      { kind: "public", body: publicBody(), tokenRefused: false },
      { kind: "unreadable", reason: "HTTP 500" },
    ];
    const titles = new Set(readings.map((reading) => byId(reading).captcha.title));
    expect(titles.size).toBe(1);
  });

  it("passes when the site reports both keys", () => {
    expect(byId(detailed()).captcha.status).toBe("pass");
  });

  it("fails a production with neither key, where every sign-up is refused", () => {
    const result = byId(detailed({ signUpCaptcha: "missing", ready: false })).captcha;
    expect(result.status).toBe("fail");
    expect(result.detail).toContain("every sign-up is refused");
    expect(result.detail).toContain("both Turnstile variables in Vercel Production");
    expect(result.detail).toContain("§7.12 steps 1-2");
  });

  it("fails a half-configured deployment, which refuses sign-up everywhere", () => {
    const result = byId(detailed({ signUpCaptcha: "misconfigured", ready: false })).captcha;
    expect(result.status).toBe("fail");
    expect(result.detail).toContain("§7.12 step 2");
  });

  it("passes a deployment that is not production and has neither key, saying what that proves", () => {
    const result = byId(detailed({ signUpCaptcha: "skipped" })).captcha;
    expect(result.status).toBe("pass");
    expect(result.detail).toContain("not a production deployment");
  });

  it.each([undefined, null, true, "ON", "off"])(
    "fails a report of %j rather than reading it as set: a deployment older than the line",
    (value) => {
      const body = { signUpCaptcha: value } as unknown as Partial<DetailedHealth>;
      const result = byId(detailed(body)).captcha;
      expect(result.status).toBe("fail");
      expect(result.detail).toContain("did not report");
    },
  );

  it("is manual without the detailed view, even when the site reports ready", () => {
    // `ready` cannot settle this: a deployment older than the line reports ready without it.
    for (const ready of [true, false]) {
      for (const tokenRefused of [true, false]) {
        const result = byId({ kind: "public", body: publicBody({ ready }), tokenRefused }).captcha;
        expect(result.status).toBe("manual");
        expect(result.detail).toContain("GOLIVE_HEALTH_TOKEN");
        expect(result.detail).toContain("§7.12 step 2");
      }
    }
  });
});

describe("healthChecks: billing's Stripe variables (#518)", () => {
  const billingEnv = (secret: boolean, webhook: boolean) => ({
    STRIPE_SECRET_KEY: secret,
    STRIPE_WEBHOOK_SECRET: webhook,
    BILLING_ENFORCED: false,
  });

  it("passes live keys", () => {
    const result = byId(detailed({ stripe: "live", billingEnv: billingEnv(true, true) })).stripe;
    expect(result.status).toBe("pass");
  });

  it.each(["off", "test"] as const)("is manual for %s: billing ships switched off", (stripe) => {
    const result = byId(detailed({ stripe })).stripe;
    expect(result.status).toBe("manual");
    expect(result.detail).toContain("§7.15");
  });

  it("fails a half-set pair and names the missing secret, never the lookup key", () => {
    const result = byId(
      detailed({ stripe: "incomplete", billingEnv: billingEnv(true, false) }),
    ).stripe;
    expect(result.status).toBe("fail");
    expect(result.detail).toContain("STRIPE_WEBHOOK_SECRET (§7.15 step 6)");
    expect(result.detail).not.toContain("STRIPE_PRICE_LOOKUP_KEY");
    expect(result.detail).not.toContain("STRIPE_SECRET_KEY");
  });

  it("reports the lookup keys the deployment's Checkout asks for (#660)", () => {
    const result = byId(
      detailed({
        stripe: "live",
        billingEnv: billingEnv(true, true),
        stripePrices: PRICE_LOOKUP_KEYS,
      }),
    ).stripe;
    expect(result.status).toBe("pass");
    expect(result.detail).toBe(
      "a live key and its webhook secret are set; prices: individual month learn_individual_monthly_v1, year learn_individual_annual_v1, semester learn_individual_semester_v1; team month learn_monthly_v1, year learn_team_annual_v1, semester learn_team_semester_v1",
    );
    // An older deployment sends no map, and the line says only what it did before.
    expect(
      byId(detailed({ stripe: "live", billingEnv: billingEnv(true, true) })).stripe.detail,
    ).toBe("a live key and its webhook secret are set");
  });

  it("ignores a prices report of the wrong shape", () => {
    for (const stripePrices of ["learn_monthly_v1", null, { team: "learn_monthly_v1" }]) {
      const body = { stripe: "live", billingEnv: billingEnv(true, true), stripePrices };
      const result = byId(detailed(body as unknown as Partial<DetailedHealth>)).stripe;
      expect(result.detail).toBe("a live key and its webhook secret are set");
    }
  });

  it.each(["misconfigured", "live_refused"] as const)("fails %s", (stripe) => {
    const result = byId(detailed({ stripe, billingEnv: billingEnv(true, true) })).stripe;
    expect(result.status).toBe("fail");
    expect(result.detail).not.toContain("unset");
  });

  it("is manual for a deployment older than the line, and without the detailed view", () => {
    expect(byId(detailed()).stripe.detail).toContain("older than this line");
    const result = byId({ kind: "public", body: publicBody(), tokenRefused: false }).stripe;
    expect(result.status).toBe("manual");
    expect(result.detail).toContain("GOLIVE_HEALTH_TOKEN");
  });
});

describe("MANUAL_STEPS", () => {
  it("are all manual and each names where to act", () => {
    expect(MANUAL_STEPS.every((step) => step.status === "manual")).toBe(true);
    expect(MANUAL_STEPS.map((step) => step.id)).toEqual([
      "realtime",
      "smtp",
      "auth-urls",
      "auth-signup",
      "auth-password",
      "auth-anonymous",
    ]);
  });
});
