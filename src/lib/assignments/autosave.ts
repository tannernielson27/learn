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
   * `keepalive`. Calling it again with nothing new waiting sends nothing.
   */
  leave(): void;
  /** Whether anything has not reached the server yet. */
  hasUnsaved(): boolean;
  /**
   * Whether leaving now could lose an answer: one waiting, one on its way in an ordinary request,
   * or saves failing. Answers sent by `leave` outlive the page, so they do not count.
   */
  atRisk(): boolean;
  /** Stops every timer; nothing more is sent. */
  dispose(): void;
}

const DEFAULT_TIMERS: Timers = {
  set: (callback, ms) => setTimeout(callback, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export function createAutosaver<R>({
  save,
  onStatus,
  debounceMs = AUTOSAVE_PAUSE_MS,
  retryMs = [2000, 5000, 10000],
  timers = DEFAULT_TIMERS,
}: AutosaveOptions<R>): Autosaver<R> {
  const queue = new Map<string, R>();
  let timer: unknown = null;
  let draining: Promise<boolean> | null = null;
  /** Saves sent by `leave`, still on their way. */
  const leaving = new Set<Promise<void>>();
  let failures = 0;
  let stopped = false;
  let disposed = false;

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

  /** What a save's answer means for the queue. False when it did not go through. */
  const settle = (itemId: string, response: R, result: SaveResult): boolean => {
    if (result.ok) return true;
    if (stopped) return false;
    if (result.final) {
      stopped = true;
      queue.clear();
      clearTimer();
      onStatus("stopped", result.refusal);
      return false;
    }
    // Put it back, unless the student has changed that item again since.
    if (!queue.has(itemId)) queue.set(itemId, response);
    failures += 1;
    onStatus("retrying", result.refusal);
    if (!disposed) schedule(retryMs[Math.min(failures - 1, retryMs.length - 1)] ?? 10000);
    return false;
  };

  const send = async (itemId: string, response: R, keepalive: boolean): Promise<SaveResult> => {
    try {
      return await save(itemId, response, { keepalive });
    } catch {
      return { ok: false, refusal: "failed", final: false };
    }
  };

  /** Sends the oldest waiting answer. False when it did not go through. */
  const sendNext = async (): Promise<boolean> => {
    const next = queue.entries().next();
    if (next.done) return true;
    const [itemId, response] = next.value;
    queue.delete(itemId);
    return settle(itemId, response, await send(itemId, response, false));
  };

  /** Everything sent: says so, once nothing is waiting or on its way. */
  const settled = () => {
    if (!stopped && queue.size === 0 && draining === null && leaving.size === 0) {
      failures = 0;
      onStatus("saved");
    }
  };

  const drain = (): Promise<boolean> => {
    if (draining) return draining;
    draining = (async () => {
      while (queue.size > 0 && !stopped && !disposed) {
        if (!(await sendNext())) return false;
      }
      return queue.size === 0 && !stopped;
    })().finally(() => {
      draining = null;
    });
    // "Saved" only after `draining` is cleared, so `settled` sees nothing left on its way.
    void draining.then((ok) => {
      if (ok) settled();
    });
    return draining;
  };

  return {
    change(itemId, response) {
      if (stopped || disposed) return;
      queue.set(itemId, response);
      onStatus(failures > 0 ? "retrying" : "saving");
      // While a retry is waiting, a new change does not jump it: the retry pause stands.
      if (failures === 0) schedule(debounceMs);
    },
    async flush() {
      if (stopped) return false;
      clearTimer();
      if (draining) await draining;
      if (leaving.size > 0) await Promise.all(leaving);
      if (stopped) return false;
      if (queue.size === 0) return true;
      return drain();
    },
    async saveNow() {
      if (stopped || disposed || failures > 0 || queue.size === 0) return;
      clearTimer();
      await drain();
    },
    leave() {
      if (stopped || disposed || queue.size === 0) return;
      clearTimer();
      // All at once, not one after another: a page going away runs nothing after this tick. Each
      // item is sent once; a newer answer for an item already on its way waits in the queue.
      const waiting = [...queue.entries()];
      queue.clear();
      for (const [itemId, response] of waiting) {
        const sending: Promise<void> = send(itemId, response, true).then((result) => {
          leaving.delete(sending);
          if (settle(itemId, response, result)) settled();
        });
        leaving.add(sending);
      }
    },
    hasUnsaved: () => queue.size > 0 || draining !== null || leaving.size > 0,
    atRisk: () => !stopped && (queue.size > 0 || draining !== null || failures > 0),
    dispose() {
      disposed = true;
      clearTimer();
    },
  };
}
