import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  EARLY_ERROR_LIMIT,
  IDLE_TIMEOUT_MS,
  type Page,
  reportClientError,
  START_DEADLINE_MS,
  startClientReporting,
} from "./reportError";

const DSN = "https://public@o0.ingest.sentry.io/0";

function fakeSentry() {
  const sentry = { startClientSentry: vi.fn(), captureException: vi.fn() };
  return { sentry, load: vi.fn(async () => sentry) };
}

/** A page that has not finished loading, with fake timers driving its timeouts. */
function fakePage(readyState: DocumentReadyState = "loading", idle = true) {
  const target = new EventTarget();
  const idleCallbacks: Array<{ run: () => void; timeout?: number }> = [];
  const page = {
    document: { readyState },
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    setTimeout: (handler: () => void, ms: number) => setTimeout(handler, ms),
    ...(idle
      ? {
          requestIdleCallback: (run: () => void, options?: { timeout?: number }) =>
            idleCallbacks.push({ run, timeout: options?.timeout }),
        }
      : {}),
  } as unknown as Page;
  const fire = (type: string, fields: Record<string, unknown> = {}) =>
    target.dispatchEvent(Object.assign(new Event(type), fields));
  const runIdle = () => idleCallbacks.splice(0).forEach(({ run }) => run());
  return { page, fire, runIdle, idleCallbacks };
}

describe("startClientReporting", () => {
  it("loads nothing when no DSN is set", () => {
    const { load } = fakeSentry();
    expect(startClientReporting(undefined, "preview", load)).toBeUndefined();
    expect(startClientReporting("  ", "preview", load)).toBeUndefined();
    expect(load).not.toHaveBeenCalled();
  });

  it("waits for the page to load and go idle before loading the SDK (perf L4)", async () => {
    vi.useFakeTimers();
    try {
      const { sentry, load } = fakeSentry();
      const { page, fire, runIdle, idleCallbacks } = fakePage();
      const started = startClientReporting(DSN, "preview", load, page);

      await vi.advanceTimersByTimeAsync(0);
      expect(load).not.toHaveBeenCalled();

      fire("load");
      expect(load).not.toHaveBeenCalled();
      expect(idleCallbacks).toEqual([expect.objectContaining({ timeout: IDLE_TIMEOUT_MS })]);

      runIdle();
      await started;
      expect(load).toHaveBeenCalledTimes(1);
      expect(sentry.startClientSentry).toHaveBeenCalledWith(DSN, "preview");

      // The deadline timer firing later starts nothing a second time.
      await vi.advanceTimersByTimeAsync(START_DEADLINE_MS);
      expect(load).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("goes straight to idle on a page that has already loaded, and uses a timeout without requestIdleCallback", async () => {
    vi.useFakeTimers();
    try {
      const { load } = fakeSentry();
      const { page } = fakePage("complete", false);
      const started = startClientReporting(DSN, "preview", load, page);
      expect(load).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(0);
      await started;
      expect(load).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("starts by the deadline even if the load event never comes", async () => {
    vi.useFakeTimers();
    try {
      const { load } = fakeSentry();
      const { page } = fakePage();
      const started = startClientReporting(DSN, "preview", load, page);
      await vi.advanceTimersByTimeAsync(START_DEADLINE_MS - 1);
      expect(load).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      await started;
      expect(load).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reports errors and rejections thrown before the SDK started, once, then stops holding them", async () => {
    const { sentry, load } = fakeSentry();
    const { page, fire, runIdle } = fakePage();
    const started = startClientReporting(DSN, "preview", load, page);

    const thrown = new Error("thrown during hydration");
    const rejected = new Error("rejected during hydration");
    fire("error", { error: thrown, message: thrown.message });
    fire("error", { error: null, message: "Script error." });
    fire("unhandledrejection", { reason: rejected });
    expect(sentry.captureException).not.toHaveBeenCalled();

    fire("load");
    runIdle();
    await started;
    expect(sentry.captureException.mock.calls).toEqual([[thrown], [rejected]]);

    // From here the SDK's own global handlers report; the queue no longer listens.
    fire("error", { error: new Error("later") });
    expect(sentry.captureException).toHaveBeenCalledTimes(2);
  });

  it("does not hold a cross-origin error that carries no error, only the browser's bare message", async () => {
    const { sentry, load } = fakeSentry();
    const { page, fire, runIdle } = fakePage();
    const started = startClientReporting(DSN, "preview", load, page);

    for (let i = 0; i < EARLY_ERROR_LIMIT; i++)
      fire("error", { error: null, message: "Script error." });
    const real = new Error("thrown after the noise");
    fire("error", { error: real, message: real.message });

    fire("load");
    runIdle();
    await started;
    expect(sentry.captureException.mock.calls).toEqual([[real]]);
  });

  it("holds at most a bounded number of early errors", async () => {
    const { sentry, load } = fakeSentry();
    const { page, fire, runIdle } = fakePage();
    const started = startClientReporting(DSN, "preview", load, page);
    for (let i = 0; i < EARLY_ERROR_LIMIT + 5; i++) fire("error", { error: new Error(`e${i}`) });
    fire("load");
    runIdle();
    await started;
    expect(sentry.captureException).toHaveBeenCalledTimes(EARLY_ERROR_LIMIT);
  });

  it("starts the SDK with the DSN and the deployment kind", async () => {
    const { sentry, load } = fakeSentry();
    await startClientReporting(DSN, "preview", load);
    expect(sentry.startClientSentry).toHaveBeenCalledWith(DSN, "preview");
  });

  it("does not throw into the page when the SDK cannot be loaded, as with an ad blocker", async () => {
    const load = vi.fn(async () => {
      throw new Error("ChunkLoadError");
    });
    await expect(startClientReporting(DSN, undefined, load)).resolves.toBeUndefined();
  });
});

describe("reportClientError", () => {
  it("sends nothing and loads nothing when no DSN is set", () => {
    const { load } = fakeSentry();
    expect(reportClientError(new Error("x"), undefined, undefined, load)).toBeUndefined();
    expect(load).not.toHaveBeenCalled();
  });

  it("starts the SDK if needed, then captures the error", async () => {
    const { sentry, load } = fakeSentry();
    const error = new Error("render failed");
    await reportClientError(error, DSN, "production", load);
    expect(sentry.startClientSentry).toHaveBeenCalledWith(DSN, "production");
    expect(sentry.captureException).toHaveBeenCalledWith(error);
  });

  it("loads at once, before the deferred start, and also sends the errors held so far", async () => {
    const { sentry, load } = fakeSentry();
    const { page, fire } = fakePage();
    void startClientReporting(DSN, "preview", load, page);
    const early = new Error("thrown before the boundary");
    fire("error", { error: early });

    const caught = new Error("caught by a route boundary");
    await reportClientError(caught, DSN, "preview", load);
    expect(load).toHaveBeenCalledTimes(1);
    expect(sentry.captureException.mock.calls).toEqual([[early], [caught]]);
  });

  it("names the environment development when Vercel does not say", async () => {
    const { sentry, load } = fakeSentry();
    await reportClientError(new Error("x"), DSN, undefined, load);
    expect(sentry.startClientSentry).toHaveBeenCalledWith(DSN, "development");
  });

  it("does not throw into the error boundary when reporting fails", async () => {
    const load = vi.fn(async () => {
      throw new Error("ChunkLoadError");
    });
    await expect(reportClientError(new Error("x"), DSN, undefined, load)).resolves.toBeUndefined();
  });
});

describe("the browser bundle", () => {
  it("reaches the Sentry SDK only through a lazy import, so a page's first load does not carry it", () => {
    const source = readFileSync(path.join(import.meta.dirname, "reportError.ts"), "utf8");
    expect(source).not.toMatch(/from\s+["']@sentry\//);
    expect(source).not.toMatch(/from\s+["']\.\/sentryClient["']/);
    expect(source).toMatch(/import\(\s*["']\.\/sentryClient["']\s*\)/);
  });
});
