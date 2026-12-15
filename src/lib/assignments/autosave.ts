/**
 * Autosave for an attempt (#208): every change is saved to the server, debounced, last write wins.
 *
 * One queue for the whole attempt, holding the newest unsent answer per item. A change replaces
 * whatever was waiting for that item, so a burst of taps becomes one save. Saves go out one at a
 * time, oldest item first, which keeps a newer answer from ever overtaking an older one for the
 * same item on the wire: the server's "last write wins" is then the student's last change.
 *
 * A save that fails is put back (unless a newer answer for that item is already waiting) and the
 * queue is tried again after a growing pause; the status says "retrying" until it goes through. A
 * refusal no retry can fix (the assignment closed, the attempt was submitted elsewhere, the student
 * was signed out) stops the queue and says why, and the page is read again.
 *
 * The pause is 2.5 s (compute pass 2026-12): a student's burst of edits to a written answer or a
 * grid is one save, not one every 800 ms. Nothing waits on the pause when the answer could be left
 * behind: a move to another question saves at once (`saveNow`), a submit sends everything first
 * (`flush`), and a page hidden or left sends everything at once with a request that outlives the
 * page (`leave`, `keepalive`).
 *
 * The server keeps the last write it receives, so the order is kept here: an item never has two
 * saves on their way at once (a leave skips an item already on its way; its newer answer follows
 * when that save settles), and a failed older save is dropped once a newer one has gone out or is
 * waiting. Keepalive bodies in flight stay under the browsers' shared quota, and a keepalive save
 * that never settles (a frozen or cached page) is given up on when the page is active again, so a
 * submit cannot hang on it.
 *
 * No React, so it can be tested with fake timers; `useAutosave` in the player wraps it.
 */
import type { AttemptRefusal } from "./attemptRefusals";

export type SaveResult = { ok: true } | { ok: false; refusal: AttemptRefusal; final: boolean };

/** How a save is sent. `keepalive`: the page may be going away, so the request must outlive it. */
export interface SaveOptions {
  keepalive: boolean;
}

/** How long a change waits for the next one before it is sent. */
export const AUTOSAVE_PAUSE_MS = 2500;

/**
 * Browsers share one 64 KiB quota across every `keepalive` request in flight. The saver keeps the
 * bodies it has in flight with `keepalive` under this; anything more goes as an ordinary request.
 */
export const KEEPALIVE_BUDGET_BYTES = 60_000;

/**
 * A `keepalive` save not settled this long after it went out, once the page is active again (after
 * a freeze or a back-forward cache restore it may never settle), is taken as failed and sent again.
 */
export const KEEPALIVE_STALE_MS = 5000;

/** idle: nothing changed yet. saving: a change is waiting or on its way. */
export type SaveStatus = "idle" | "saving" | "saved" | "retrying" | "stopped";

export interface Timers {
  set: (callback: () => void, ms: number) => unknown;
  clear: (handle: unknown) => void;
}

export interface AutosaveOptions<R> {
  save: (itemId: string, response: R, options: SaveOptions) => Promise<SaveResult>;
  onStatus: (status: SaveStatus, refusal?: AttemptRefusal) => void;
  /** How long a change waits for the next one before it is sent. */
  debounceMs?: number;
  /** The pauses between retries; the last one repeats. */
  retryMs?: readonly number[];
  timers?: Timers;
  /** The bytes a save of this answer puts on the wire, for the keepalive budget. */
  sizeOf?: (itemId: string, response: R) => number;
  keepaliveBudgetBytes?: number;
  keepaliveStaleMs?: number;
}

export interface Autosaver<R> {
  /** A new answer for an item. */
  change(itemId: string, response: R): void;
  /** Sends everything waiting now. True when nothing is left unsaved. */
  flush(): Promise<boolean>;
  /**
   * A move to another question: sends what is waiting now rather than after the pause. While a
   * retry is waiting its pause stands, as it does for a change.
   */
  saveNow(): Promise<void>;
  /**
   * The page is hidden or going away: sends every waiting answer at once, in this same tick, with
   * `keepalive` (within the budget). A question with a save already on its way is not sent twice:
   * its newer answer follows as soon as that save settles. Calling it again with nothing new
   * waiting sends nothing.
   */
  leave(): void;
  /**
   * The page is active again (shown, or restored from the back-forward cache): a keepalive save
   * that has gone stale is taken as failed and the answer sent again.
   */
  resume(): void;
  /**
   * Whether any answer is not yet confirmed stored: waiting, on its way (with or without
   * `keepalive`), or failing. Leaving now asks first when it is.
   */
  hasUnsaved(): boolean;
  /** Stops every timer; nothing more is sent. */
  dispose(): void;
}

const DEFAULT_TIMERS: Timers = {
  set: (callback, ms) => setTimeout(callback, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/** An answer and when it was made: a higher `version` is a newer change. */
interface Entry<R> {
  response: R;
  version: number;
}

/** A save on its way. At most one per item, so two can never land out of order. */
interface Flight {
  version: number;
  keepalive: boolean;
  /** Settled, or given up on as stale. */
  done: Promise<void>;
  stale: boolean;
  abandon: () => void;
}

export function createAutosaver<R>({
  save,
  onStatus,
  debounceMs = AUTOSAVE_PAUSE_MS,
  retryMs = [2000, 5000, 10000],
  timers = DEFAULT_TIMERS,
  sizeOf = () => 0,
  keepaliveBudgetBytes = KEEPALIVE_BUDGET_BYTES,
  keepaliveStaleMs = KEEPALIVE_STALE_MS,
}: AutosaveOptions<R>): Autosaver<R> {
  /** The newest unsent answer per item, oldest item first. */
  const queue = new Map<string, Entry<R>>();
  const inFlight = new Map<string, Flight>();
  /** The newest version sent per item: an older send that fails is not put back over it. */
  const sentVersion = new Map<string, number>();
  let version = 0;
  let keepaliveBytes = 0;
  let timer: unknown = null;
  let draining: Promise<boolean> | null = null;
  let failures = 0;
  let stopped = false;
  let disposed = false;
  /** The page is hidden or going away: what follows a settled save goes with `keepalive`. */
  let away = false;

  const clearTimer = () => {
    if (timer !== null) timers.clear(timer);
    timer = null;
  };

  const schedule = (ms: number) => {
    clearTimer();
    timer = timers.set(() => {
      timer = null;
      void drain();
    }, ms);
  };

  /** Puts a failed or stale answer back, unless a newer one for the item is waiting or sent. */
  const putBack = (itemId: string, entry: Entry<R>) => {
    if (queue.has(itemId)) return;
    if ((sentVersion.get(itemId) ?? 0) > entry.version) return;
    queue.set(itemId, entry);
  };

  /** What a save's answer means for the queue. False when it did not go through. */
  const settle = (itemId: string, entry: Entry<R>, result: SaveResult): boolean => {
    if (result.ok) return true;
    if (stopped) return false;
    if (result.final) {
      stopped = true;
      queue.clear();
      clearTimer();
      onStatus("stopped", result.refusal);
      return false;
    }
    // Every other refusal, `rate_limited` among them, stays queued and is tried again.
    putBack(itemId, entry);
    // Saves sent together on a leave that fail together are one failure, with one retry.
    if (timer === null || failures === 0) {
      failures += 1;
      if (!disposed) schedule(retryMs[Math.min(failures - 1, retryMs.length - 1)] ?? 10000);
    }
    onStatus("retrying", result.refusal);
    return false;
  };

  const call = async (itemId: string, response: R, keepalive: boolean): Promise<SaveResult> => {
    try {
      return await save(itemId, response, { keepalive });
    } catch {
      return { ok: false, refusal: "failed", final: false };
    }
  };

  /** The oldest waiting answer whose item has nothing on its way. */
  const nextSendable = (): [string, Entry<R>] | null => {
    for (const waiting of queue) if (!inFlight.has(waiting[0])) return waiting;
    return null;
  };

  /** Everything sent: says so, once nothing is waiting or on its way. */
  const settled = () => {
    if (!stopped && queue.size === 0 && draining === null && inFlight.size === 0) {
      failures = 0;
      onStatus("saved");
    }
  };

  /**
   * Sends one item's waiting answer. Resolves false when it did not go through, and true when it
   * did or when it went stale (its answer is then waiting again).
   */
  const start = (itemId: string, entry: Entry<R>, wantKeepalive: boolean): Promise<boolean> => {
    queue.delete(itemId);
    sentVersion.set(itemId, entry.version);
    const bytes = wantKeepalive ? sizeOf(itemId, entry.response) : 0;
    const keepalive = wantKeepalive && keepaliveBytes + bytes <= keepaliveBudgetBytes;
    if (keepalive) keepaliveBytes += bytes;

    let resolve: (ok: boolean) => void = () => {};
    const outcome = new Promise<boolean>((r) => {
      resolve = r;
    });
    let over = false;
    let staleTimer: unknown = null;
    const finish = () => {
      over = true;
      if (keepalive) keepaliveBytes -= bytes;
      if (staleTimer !== null) timers.clear(staleTimer);
      staleTimer = null;
      if (inFlight.get(itemId) === flight) inFlight.delete(itemId);
    };
    const flight: Flight = {
      version: entry.version,
      keepalive,
      done: outcome.then(() => undefined),
      stale: false,
      abandon: () => {
        if (over) return;
        finish();
        // Taken as failed: the answer waits again (rule as for a failure) and goes out at once.
        if (!stopped) putBack(itemId, entry);
        resolve(true);
        if (!stopped && !disposed) void drain();
      },
    };
    inFlight.set(itemId, flight);
    if (keepalive) {
      staleTimer = timers.set(() => {
        staleTimer = null;
        flight.stale = true;
        if (!away) flight.abandon();
      }, keepaliveStaleMs);
    }

    void call(itemId, entry.response, keepalive).then((result) => {
      // Given up on as stale: what comes back now says nothing about the newer send.
      if (over) return;
      finish();
      const ok = settle(itemId, entry, result);
      if (ok && queue.has(itemId) && !stopped && !disposed) {
        // A newer answer waited for this one: it goes now, with `keepalive` while the page is away.
        if (away) void start(itemId, queue.get(itemId) as Entry<R>, true);
        else void drain();
      } else if (ok) settled();
      resolve(ok);
    });
    return outcome;
  };

  const drain = (): Promise<boolean> => {
    if (draining) return draining;
    draining = (async () => {
      for (;;) {
        if (stopped || disposed) return false;
        const next = nextSendable();
        if (!next) return true;
        if (!(await start(next[0], next[1], away))) return false;
      }
    })().finally(() => {
      draining = null;
    });
    // "Saved" only after `draining` is cleared, so `settled` sees nothing left on its way. An
    // answer freed in the moment between the loop ending and `draining` clearing goes now.
    void draining.then((ok) => {
      if (!ok) return;
      if (nextSendable() && !stopped && !disposed) void drain();
      else settled();
    });
    return draining;
  };

  return {
    change(itemId, response) {
      if (stopped || disposed) return;
      away = false;
      version += 1;
      queue.set(itemId, { response, version });
      onStatus(failures > 0 ? "retrying" : "saving");
      // While a retry is waiting, a new change does not jump it: the retry pause stands.
      if (failures === 0) schedule(debounceMs);
    },
    async flush() {
      if (stopped) return false;
      clearTimer();
      for (;;) {
        if (stopped) return false;
        if (queue.size === 0 && inFlight.size === 0 && draining === null) return true;
        if (draining || nextSendable()) {
          if (!(await drain())) return false;
          continue;
        }
        // Only saves sent on their own are left, each with nothing else to send for its item
        // until it settles. One that went stale is given up on and sent again by the drain.
        const before = failures;
        await Promise.race([...inFlight.values()].map((flight) => flight.done));
        if (failures > before) return false;
      }
    },
    async saveNow() {
      if (stopped || disposed || failures > 0 || queue.size === 0) return;
      clearTimer();
      await drain();
    },
    leave() {
      if (stopped || disposed) return;
      away = true;
      if (queue.size === 0) return;
      clearTimer();
      // All at once, not one after another: a page going away runs nothing after this tick. An
      // item with a save already on its way is skipped: its newer answer follows that save.
      for (const [itemId, entry] of [...queue]) {
        if (!inFlight.has(itemId)) void start(itemId, entry, true);
      }
    },
    resume() {
      away = false;
      for (const flight of [...inFlight.values()]) if (flight.stale) flight.abandon();
    },
    hasUnsaved: () =>
      !stopped && (queue.size > 0 || draining !== null || inFlight.size > 0 || failures > 0),
    dispose() {
      disposed = true;
      clearTimer();
    },
  };
}
