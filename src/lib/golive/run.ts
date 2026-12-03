/**
 * Runs every go-live check in order and never throws (#237): a check that cannot run is a failing
 * line (or a manual one, for GitHub) whose reason has any secret-looking text masked.
 */
import {
  backupCheck,
  exposedSchemasCheck,
  healthChecks,
  MANUAL_STEPS,
  migrationsCheck,
  reminderJobCheck,
  sessionStateCheck,
  sweepJobCheck,
  type HealthReading,
} from "./checks.ts";
import { AUTH_CHECK_TITLES, authConfigChecks, readAuthConfig } from "./authConfig.ts";
import {
  probeExposedSchemas,
  readAppliedMigrations,
  readHealth,
  readLatestBackup,
  readReminderJob,
  readSessionState,
  readSweepJob,
  type FetchLike,
  type Gh,
  type Query,
} from "./sources.ts";
import {
  decideCatalogKey,
  isProductionTarget,
  readStripeCatalog,
  stripeCatalogCheck,
  stripeCatalogLine,
  STRIPE_CATALOG_ID,
  type StripeCatalogClient,
} from "./stripeCatalog.ts";
import type { CheckResult, CheckStatus } from "./types.ts";

export interface GoLiveOptions {
  siteUrl: string;
  /** What `/api/health` should report as its project: the hosted ref, or `local`. */
  expectedProject: string;
  supabaseUrl: string;
  /** For the exposed-schemas probe; null makes that line manual. */
  publishableKey: string | null;
  /** The deployment's CRON_SECRET, for the per-variable view; null reads the public view. */
  healthToken: string | null;
  /** Versions from `supabase/migrations`. */
  repoMigrations: readonly string[];
  /**
   * The hosted project and a Management API token (`SUPABASE_ACCESS_TOKEN`), to check the Auth
   * config (#307, #359). Null keeps those lines manual.
   */
  authConfig: { ref: string; token: string } | null;
  /**
   * `STRIPE_SECRET_KEY` from the shell running the check, never `.env.local` (#669), to read the
   * Stripe catalog and webhook endpoints. Null keeps that line manual.
   */
  stripeKey: string | null;
}

export interface GoLiveDeps {
  query: Query;
  fetch: FetchLike;
  gh: Gh;
  now: () => Date;
  /** Builds a Stripe client for the key; called only once the key is accepted for the target. */
  stripe: (key: string) => StripeCatalogClient;
}

const SECRET_PATTERNS: readonly RegExp[] = [
  /sb_(?:secret|publishable)_[\w-]+/g,
  /sbp_[\w-]+/g,
  /re_[A-Za-z0-9_]{8,}/g,
  /eyJ[\w-]+\.[\w-]+\.[\w-]+/g,
  /postgres(?:ql)?:\/\/\S+/g,
  /Bearer\s+\S+/gi,
  /(?:password|token|secret|key)=\S+/gi,
  /\b(?:sk|rk|pk)_(?:live|test)_\w+/g,
  /\bwhsec_\S+/g,
];

const MAX_REASON = 200;

/** The first line of an error, with anything that looks like a key, token or URL with a password masked. */
export function redact(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  const firstLine = text.split(/\r?\n/).find((part) => part.trim()) ?? "unknown error";
  const masked = SECRET_PATTERNS.reduce(
    (acc, pattern) => acc.replace(pattern, "[redacted]"),
    firstLine,
  );
  return masked.length > MAX_REASON ? `${masked.slice(0, MAX_REASON)}...` : masked;
}

async function guarded(
  id: string,
  title: string,
  onError: CheckStatus,
  hint: string,
  run: () => Promise<CheckResult | CheckResult[]>,
): Promise<CheckResult[]> {
  try {
    const result = await run();
    return Array.isArray(result) ? result : [result];
  } catch (error) {
    const detail = [`could not check: ${redact(error)}.`, hint].filter(Boolean).join(" ");
    return [{ id, title, status: onError, detail }];
  }
}

const DB_HINT = "Is the stack running, or are you signed in (supabase login)?";

const SCHEMAS_TITLE = "the Data API exposes only public and graphql_public";

function schemasStep(options: GoLiveOptions, deps: GoLiveDeps): () => Promise<CheckResult[]> {
  const key = options.publishableKey;
  if (key === null) {
    const detail =
      "pass --publishable-key (the sb_publishable_ key, which is public) to check, or look in Project Settings > Data API";
    return async () => [{ id: "schemas", title: SCHEMAS_TITLE, status: "manual", detail }];
  }
  return () =>
    guarded("schemas", SCHEMAS_TITLE, "fail", "", async () =>
      exposedSchemasCheck(await probeExposedSchemas(deps.fetch, options.supabaseUrl, key)),
    );
}

const AUTH_HINT =
  "Is SUPABASE_ACCESS_TOKEN a current personal access token (supabase.com/dashboard/account/tokens)?";

/**
 * The Auth config lines (#307, #359). One read feeds them all, so a read that fails fails every
 * line rather than printing one and silently dropping the others.
 */
async function authConfigStep(
  fetchImpl: FetchLike,
  auth: { ref: string; token: string },
  siteUrl: string,
): Promise<CheckResult[]> {
  try {
    return authConfigChecks(await readAuthConfig(fetchImpl, auth.ref, auth.token), siteUrl);
  } catch (error) {
    const detail = `could not read the Auth config: ${redact(error)}. ${AUTH_HINT}`;
    return AUTH_CHECK_TITLES.map(({ id, title }) => ({ id, title, status: "fail", detail }));
  }
}

/**
 * The Stripe catalog line (#669). A key the target may not use is refused before any client is
 * built, so a test key never stands in for production's live catalog.
 */
async function stripeCatalogStep(options: GoLiveOptions, deps: GoLiveDeps): Promise<CheckResult[]> {
  const decision = decideCatalogKey(
    options.stripeKey,
    isProductionTarget(options.siteUrl, options.expectedProject),
  );
  if (decision.kind !== "run") return [stripeCatalogLine(decision)];
  return guarded(
    STRIPE_CATALOG_ID,
    "the Stripe account has every plan price, and its webhook hears every event",
    "fail",
    "Can the key read Prices and Webhook Endpoints (docs/05 §7.11)?",
    async () =>
      stripeCatalogCheck(
        await readStripeCatalog(deps.stripe(decision.key), decision.mode),
        options.siteUrl,
      ),
  );
}

/** One check at a time, in the order the report prints them: no burst of CLI processes. */
export async function runGoLiveCheck(
  options: GoLiveOptions,
  deps: GoLiveDeps,
): Promise<CheckResult[]> {
  const { query } = deps;
  const steps: readonly (() => Promise<CheckResult[]>)[] = [
    () =>
      guarded(
        "migrations",
        "migrations applied match supabase/migrations",
        "fail",
        DB_HINT,
        async () => migrationsCheck(options.repoMigrations, await readAppliedMigrations(query)),
      ),
    schemasStep(options, deps),
    () =>
      guarded(
        "anon-state",
        "anon cannot read every row of live.session_public_state",
        "fail",
        DB_HINT,
        async () => sessionStateCheck(await readSessionState(query)),
      ),
    async () => {
      // A site that cannot be reached still prints all three of its lines, each failing.
      const reading = await readHealth(deps.fetch, options.siteUrl, options.healthToken).catch(
        (error: unknown): HealthReading => ({ kind: "unreadable", reason: redact(error) }),
      );
      return healthChecks(reading, options.expectedProject);
    },
    () => stripeCatalogStep(options, deps),
    () =>
      guarded("cron", "the reminder job is scheduled", "fail", DB_HINT, async () =>
        reminderJobCheck(await readReminderJob(query)),
      ),
    () =>
      guarded(
        "rate-limit-sweep",
        "the rate-limit sweep job is scheduled",
        "fail",
        DB_HINT,
        async () => sweepJobCheck(await readSweepJob(query)),
      ),
    () =>
      guarded(
        "backup",
        "the backup workflow succeeded in the last 26 hours",
        "manual",
        "Check GitHub > Actions > db backup by hand, or run gh auth login (docs/05 §7.10).",
        async () => backupCheck(await readLatestBackup(deps.gh), deps.now()),
      ),
  ];
  const auth = options.authConfig;
  const authStep = auth ? [() => authConfigStep(deps.fetch, auth, options.siteUrl)] : [];
  const results: CheckResult[] = [];
  for (const step of [...steps, ...authStep]) results.push(...(await step()));
  // A step that ran replaces its manual line.
  const ran = new Set(results.map((result) => result.id));
  return [...results, ...MANUAL_STEPS.filter((step) => !ran.has(step.id))];
}
