/**
 * The browser's way to Sentry (#235), used by `src/instrumentation-client.ts` and by every route
 * error boundary.
 *
 * **Off without a DSN.** `NEXT_PUBLIC_SENTRY_DSN` is inlined at build time, so a build without it
 * never loads the SDK and never makes a request.
 *
 * **Lazy with one.** The SDK is loaded with `import()`, so it is its own chunk, fetched after the
 * page has loaded and the browser is idle (perf L4) rather than alongside the page's own chunks —
 * the student's phone on a classroom network pays nothing up front. Until the SDK starts, uncaught
 * errors and rejections are held in a short queue and sent once it does, so starting late loses
 * nothing. An error that reaches a route boundary loads the chunk at once, without waiting.
 */
import { sentryDsn, sentryEnvironment } from "./options";

type SentryClient = {
  startClientSentry: (dsn: string, environment: string) => void;
  captureException: (error: unknown) => unknown;
};
type Load = () => Promise<SentryClient>;

const loadSentryClient: Load = () => import("./sentryClient");

/** What the deferred start needs from the browser; a parameter so tests can drive it. */
export type Page = Pick<Window, "addEventListener" | "removeEventListener" | "setTimeout"> & {
  readonly document: Pick<Document, "readyState">;
  readonly requestIdleCallback?: Window["requestIdleCallback"];
};

/** How long an idle callback may wait once the page has loaded. */
export const IDLE_TIMEOUT_MS = 2_000;
/** The latest the SDK starts, even if `load` never fires (a resource that hangs). */
export const START_DEADLINE_MS = 10_000;
/** Early errors kept until the SDK starts; a page that throws in a loop should not grow this. */
export const EARLY_ERROR_LIMIT = 20;

/** What the browser reports for an error thrown by a script from another origin. */
const CROSS_ORIGIN_MESSAGE = /^Script error\.?$/;

/**
 * Reporting must never become a second error. If the chunk is blocked (an ad blocker, a dropped
 * connection) the page carries on exactly as it would with Sentry off; there is nowhere left to
 * report that to, and the student's screen is what matters.
 */
const ignoreReportingFailure = () => undefined;

const browserPage = (): Page | undefined => (typeof window === "undefined" ? undefined : window);

/**
 * Calls `start` once, after the window's `load` event and then an idle callback (or a zero
 * timeout where there is none, as in Safari), and in any case by `START_DEADLINE_MS`.
 */
export function afterPageIdle(page: Page, start: () => void): void {
  let started = false;
  const once = () => {
    if (started) return;
    started = true;
    page.removeEventListener("load", onLoad);
    start();
  };
  const onLoad = () => {
    if (typeof page.requestIdleCallback === "function") {
      page.requestIdleCallback(once, { timeout: IDLE_TIMEOUT_MS });
    } else {
      page.setTimeout(once, 0);
    }
  };
  page.setTimeout(once, START_DEADLINE_MS);
  if (page.document.readyState === "complete") onLoad();
  else page.addEventListener("load", onLoad);
}

/** Uncaught errors seen before the SDK started, and the listeners collecting them. */
let early: { errors: unknown[]; stop: () => void } | null = null;

function holdEarlyErrors(page: Page): void {
  early?.stop();
  const errors: unknown[] = [];
  const hold = (error: unknown) => {
    if (errors.length < EARLY_ERROR_LIMIT) errors.push(error);
  };
  const onError = (event: ErrorEvent) => {
    // A cross-origin script's error reaches the page as this bare message with no error and no
    // stack. Sentry drops it by default, so holding it would only crowd out errors worth sending.
    if (event.error == null && CROSS_ORIGIN_MESSAGE.test(event.message)) return;
    hold(event.error ?? event.message);
  };
  const onRejection = (event: PromiseRejectionEvent) => hold(event.reason);
  page.addEventListener("error", onError);
  page.addEventListener("unhandledrejection", onRejection);
  early = {
    errors,
    stop: () => {
      page.removeEventListener("error", onError);
      page.removeEventListener("unhandledrejection", onRejection);
    },
  };
}

/** Starts the SDK, then hands it whatever was held; its own global handlers take over from here. */
function start(sentry: SentryClient, dsn: string, vercelEnv: string | undefined): void {
  sentry.startClientSentry(dsn, sentryEnvironment(vercelEnv));
  if (early === null) return;
  const { errors, stop } = early;
  early = null;
  stop();
  for (const error of errors) sentry.captureException(error);
}

/**
 * Starts the browser SDK when a DSN is set, once the page has loaded and gone idle. Returns
 * undefined, having done nothing, when not.
 */
export function startClientReporting(
  dsnValue: string | undefined = process.env.NEXT_PUBLIC_SENTRY_DSN,
  vercelEnv: string | undefined = process.env.NEXT_PUBLIC_VERCEL_ENV,
  load: Load = loadSentryClient,
  page: Page | undefined = browserPage(),
): Promise<void> | undefined {
  const dsn = sentryDsn(dsnValue);
  if (!dsn) return undefined;
  if (page !== undefined) holdEarlyErrors(page);
  const ready =
    page === undefined
      ? Promise.resolve()
      : new Promise<void>((resolve) => afterPageIdle(page, resolve));
  return ready
    .then(load)
    .then((sentry) => start(sentry, dsn, vercelEnv))
    .catch(ignoreReportingFailure);
}

/**
 * Reports an error a route boundary caught, loading the SDK at once if the deferred start has not
 * yet. Does nothing, and loads nothing, without a DSN.
 */
export function reportClientError(
  error: unknown,
  dsnValue: string | undefined = process.env.NEXT_PUBLIC_SENTRY_DSN,
  vercelEnv: string | undefined = process.env.NEXT_PUBLIC_VERCEL_ENV,
  load: Load = loadSentryClient,
): Promise<void> | undefined {
  const dsn = sentryDsn(dsnValue);
  if (!dsn) return undefined;
  return load()
    .then((sentry) => {
      start(sentry, dsn, vercelEnv);
      sentry.captureException(error);
    })
    .catch(ignoreReportingFailure);
}
