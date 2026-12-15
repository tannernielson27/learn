import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AUTOSAVE_PAUSE_MS,
  KEEPALIVE_BUDGET_BYTES,
  KEEPALIVE_STALE_MS,
  createAutosaver,
  type SaveOptions,
  type SaveResult,
  type SaveStatus,
} from "./autosave";

type Answer = { choice: string };

function harness(results: SaveResult[] = []) {
  const sent: [string, string][] = [];
  const statuses: SaveStatus[] = [];
  const replies = [...results];
  const keepalive: boolean[] = [];
  const save = vi.fn(
    async (itemId: string, response: Answer, options?: SaveOptions): Promise<SaveResult> => {
      sent.push([itemId, response.choice]);
      keepalive.push(options?.keepalive ?? false);
      return replies.shift() ?? { ok: true };
    },
  );
  const saver = createAutosaver<Answer>({
    save,
    onStatus: (status) => statuses.push(status),
    debounceMs: 800,
    retryMs: [2000, 5000],
  });
  return { saver, save, sent, statuses, keepalive };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("createAutosaver", () => {
  it("waits for a pause, then sends only the newest answer per item", async () => {
    const { saver, sent, statuses } = harness();
    saver.change("item-1", { choice: "a" });
    saver.change("item-1", { choice: "b" });
    saver.change("item-2", { choice: "x" });
    expect(sent).toEqual([]);
    expect(saver.hasUnsaved()).toBe(true);

    await vi.advanceTimersByTimeAsync(800);
    expect(sent).toEqual([
      ["item-1", "b"],
      ["item-2", "x"],
    ]);
    expect(statuses.at(-1)).toBe("saved");
    expect(saver.hasUnsaved()).toBe(false);
  });

  it("puts a failed save back and retries it after a growing pause, saying so", async () => {
    const { saver, sent, statuses } = harness([
      { ok: false, refusal: "failed", final: false },
      { ok: false, refusal: "rate_limited", final: false },
    ]);
    saver.change("item-1", { choice: "a" });
    await vi.advanceTimersByTimeAsync(800);
    expect(statuses.at(-1)).toBe("retrying");

    await vi.advanceTimersByTimeAsync(1999);
    expect(sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(sent).toHaveLength(2);
    expect(statuses.at(-1)).toBe("retrying");

    await vi.advanceTimersByTimeAsync(5000);
    expect(sent).toEqual([
      ["item-1", "a"],
      ["item-1", "a"],
      ["item-1", "a"],
    ]);
    expect(statuses.at(-1)).toBe("saved");
  });

  it("never re-sends an old answer over a newer one made while it was failing", async () => {
    const { saver, sent } = harness([{ ok: false, refusal: "failed", final: false }]);
    saver.change("item-1", { choice: "old" });
    await vi.advanceTimersByTimeAsync(800);
    saver.change("item-1", { choice: "new" });
    await vi.advanceTimersByTimeAsync(2000);
    expect(sent).toEqual([
      ["item-1", "old"],
      ["item-1", "new"],
    ]);
  });

  it("treats a thrown save like a failed one", async () => {
    const statuses: SaveStatus[] = [];
    const saver = createAutosaver<Answer>({
      save: async () => {
        throw new Error("offline");
      },
      onStatus: (status) => statuses.push(status),
    });
    saver.change("item-1", { choice: "a" });
    await vi.advanceTimersByTimeAsync(AUTOSAVE_PAUSE_MS);
    expect(statuses.at(-1)).toBe("retrying");
    saver.dispose();
  });

  it("stops on a refusal no retry can fix and says why", async () => {
    const reasons: (string | undefined)[] = [];
    const { save } = harness();
    save.mockResolvedValueOnce({ ok: false, refusal: "closed", final: true });
    const saver = createAutosaver<Answer>({
      save,
      onStatus: (status, refusal) => reasons.push(`${status}:${refusal ?? ""}`),
    });
    saver.change("item-1", { choice: "a" });
    saver.change("item-2", { choice: "b" });
    await vi.advanceTimersByTimeAsync(AUTOSAVE_PAUSE_MS);
    expect(reasons.at(-1)).toBe("stopped:closed");
    expect(save).toHaveBeenCalledTimes(1);
    saver.change("item-3", { choice: "c" });
    await vi.advanceTimersByTimeAsync(5000);
    expect(save).toHaveBeenCalledTimes(1);
    expect(await saver.flush()).toBe(false);
  });

  it("flushes at once for a submit, and says whether everything reached the server", async () => {
    const { saver, sent } = harness();
    saver.change("item-1", { choice: "a" });
    expect(await saver.flush()).toBe(true);
    expect(sent).toEqual([["item-1", "a"]]);
    expect(await saver.flush()).toBe(true);

    const failing = harness([{ ok: false, refusal: "failed", final: false }]);
    failing.saver.change("item-1", { choice: "a" });
    expect(await failing.saver.flush()).toBe(false);
    expect(failing.saver.hasUnsaved()).toBe(true);
    failing.saver.dispose();
  });

  it("waits for a save already on its way before flushing", async () => {
    let release: (value: SaveResult) => void = () => {};
    const sent: string[] = [];
    const saver = createAutosaver<Answer>({
      save: (_itemId, response) => {
        sent.push(response.choice);
        return sent.length === 1
          ? new Promise<SaveResult>((resolve) => {
              release = resolve;
            })
          : Promise.resolve({ ok: true });
      },
      onStatus: () => {},
    });
    saver.change("item-1", { choice: "a" });
    await vi.advanceTimersByTimeAsync(AUTOSAVE_PAUSE_MS);
    saver.change("item-1", { choice: "b" });
    const flushed = saver.flush();
    release({ ok: true });
    expect(await flushed).toBe(true);
    expect(sent).toEqual(["a", "b"]);
  });

  it("sends nothing after it is disposed", async () => {
    const { saver, save } = harness();
    saver.change("item-1", { choice: "a" });
    saver.dispose();
    await vi.advanceTimersByTimeAsync(5000);
    expect(save).not.toHaveBeenCalled();
    saver.change("item-1", { choice: "b" });
    await vi.advanceTimersByTimeAsync(5000);
    expect(save).not.toHaveBeenCalled();
  });
});

/**
 * The compute pass (2026-12, B9): a longer pause, and a save at once whenever the answer could
 * otherwise be left behind: a move to another question, a submit, the page hidden or left.
 */
describe("createAutosaver, the 2.5 s pause and saving at once", () => {
  function defaults(results: SaveResult[] = []) {
    const sent: [string, string, boolean][] = [];
    const statuses: SaveStatus[] = [];
    const replies = [...results];
    const save = vi.fn(
      async (itemId: string, response: Answer, options?: SaveOptions): Promise<SaveResult> => {
        sent.push([itemId, response.choice, options?.keepalive ?? false]);
        return replies.shift() ?? { ok: true };
      },
    );
    const saver = createAutosaver<Answer>({ save, onStatus: (status) => statuses.push(status) });
    return { saver, save, sent, statuses };
  }

  it("waits 2.5 s by default", () => {
    expect(AUTOSAVE_PAUSE_MS).toBe(2500);
  });

  it("makes one save, carrying the last value, for a burst of changes inside 2.5 s", async () => {
    const { saver, sent, statuses } = defaults();
    for (const choice of ["a", "b", "c"]) {
      saver.change("item-1", { choice });
      await vi.advanceTimersByTimeAsync(700);
    }
    saver.change("item-1", { choice: "d" });
    // 2.1 s of changes, then the pause runs from the last one.
    await vi.advanceTimersByTimeAsync(AUTOSAVE_PAUSE_MS - 1);
    expect(sent).toEqual([]);
    expect(statuses.at(-1)).toBe("saving");
    await vi.advanceTimersByTimeAsync(1);
    expect(sent).toEqual([["item-1", "d", false]]);
    expect(statuses.at(-1)).toBe("saved");
  });

  it("counts six changes a second apart, then a move: six saves before, one now", async () => {
    // Before: an 800 ms pause, and a move did not save.
    const before = harness();
    for (const choice of ["1", "2", "3", "4", "5", "6"]) {
      before.saver.change("item-1", { choice });
      await vi.advanceTimersByTimeAsync(1000);
    }
    await vi.advanceTimersByTimeAsync(10_000);
    expect(before.sent).toHaveLength(6);

    const { saver, sent } = defaults();
    for (const choice of ["1", "2", "3", "4", "5", "6"]) {
      saver.change("item-1", { choice });
      await vi.advanceTimersByTimeAsync(1000);
    }
    await saver.saveNow();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sent).toEqual([["item-1", "6", false]]);
  });

  it("saves at once on a move to another question, without waiting for the pause", async () => {
    const { saver, sent, statuses } = defaults();
    saver.change("item-1", { choice: "a" });
    await saver.saveNow();
    expect(sent).toEqual([["item-1", "a", false]]);
    expect(statuses).toEqual(["saving", "saved"]);
    // The pause that was waiting is gone: nothing goes out twice.
    await vi.advanceTimersByTimeAsync(5000);
    expect(sent).toHaveLength(1);
    // Nothing waiting, nothing sent.
    await saver.saveNow();
    expect(sent).toHaveLength(1);
  });

  it("leaves a retry's pause standing on a move, and retries as before", async () => {
    const { saver, sent, statuses } = defaults([{ ok: false, refusal: "failed", final: false }]);
    saver.change("item-1", { choice: "a" });
    await vi.advanceTimersByTimeAsync(AUTOSAVE_PAUSE_MS);
    expect(statuses.at(-1)).toBe("retrying");
    await saver.saveNow();
    expect(sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2000);
    expect(sent).toEqual([
      ["item-1", "a", false],
      ["item-1", "a", false],
    ]);
    expect(statuses.at(-1)).toBe("saved");
  });

  it("saves every waiting answer at once with keepalive when the page is hidden or left", async () => {
    const { saver, sent, statuses } = defaults();
    saver.change("item-1", { choice: "a" });
    saver.change("item-2", { choice: "b" });
    saver.leave();
    // Sent in the same tick: a page going away runs no more timers or awaits.
    expect(sent).toEqual([
      ["item-1", "a", true],
      ["item-2", "b", true],
    ]);
    // visibilitychange then pagehide: the second finds nothing left to send.
    saver.leave();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sent).toHaveLength(2);
    expect(statuses).toEqual(["saving", "saving", "saved"]);
    expect(saver.hasUnsaved()).toBe(false);
  });

  it("sends nothing on leaving when nothing is waiting", async () => {
    const { saver, sent } = defaults();
    saver.change("item-1", { choice: "a" });
    await vi.advanceTimersByTimeAsync(AUTOSAVE_PAUSE_MS);
    saver.leave();
    expect(sent).toEqual([["item-1", "a", false]]);
  });

  it("puts a failed keepalive save back and retries it if the page comes back", async () => {
    const { saver, sent, statuses } = defaults([{ ok: false, refusal: "failed", final: false }]);
    saver.change("item-1", { choice: "a" });
    saver.leave();
    await vi.advanceTimersByTimeAsync(0);
    expect(statuses.at(-1)).toBe("retrying");
    expect(saver.hasUnsaved()).toBe(true);
    saver.resume();
    await vi.advanceTimersByTimeAsync(2000);
    expect(sent).toEqual([
      ["item-1", "a", true],
      ["item-1", "a", false],
    ]);
    expect(statuses.at(-1)).toBe("saved");
  });

  it("does not put back a failed keepalive save over a newer answer", async () => {
    const { saver, sent } = defaults([{ ok: false, refusal: "failed", final: false }]);
    saver.change("item-1", { choice: "old" });
    saver.leave();
    saver.change("item-1", { choice: "new" });
    await vi.advanceTimersByTimeAsync(2000);
    expect(sent).toEqual([
      ["item-1", "old", true],
      ["item-1", "new", false],
    ]);
  });

  it("stops on a final refusal from a keepalive save", async () => {
    const { saver, sent, statuses } = defaults([{ ok: false, refusal: "closed", final: true }]);
    saver.change("item-1", { choice: "a" });
    saver.leave();
    await vi.advanceTimersByTimeAsync(0);
    expect(statuses.at(-1)).toBe("stopped");
    saver.change("item-1", { choice: "b" });
    saver.leave();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sent).toHaveLength(1);
  });

  it("waits for keepalive saves on their way before a submit says all is saved", async () => {
    let release: (value: SaveResult) => void = () => {};
    const sent: string[] = [];
    const saver = createAutosaver<Answer>({
      save: (_itemId, response) => {
        sent.push(response.choice);
        return new Promise<SaveResult>((resolve) => {
          release = resolve;
        });
      },
      onStatus: () => {},
    });
    saver.change("item-1", { choice: "a" });
    saver.leave();
    expect(saver.hasUnsaved()).toBe(true);
    let done = false;
    const flushed = saver.flush().then((value) => {
      done = true;
      return value;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe(false);
    release({ ok: true });
    expect(await flushed).toBe(true);
    expect(sent).toEqual(["a"]);
  });

  it("still saves a pending change when flushed on unmount, then disposed", async () => {
    const { saver, sent } = defaults();
    saver.change("item-1", { choice: "a" });
    await saver.flush().finally(() => saver.dispose());
    expect(sent).toEqual([["item-1", "a", false]]);
  });
});

/**
 * The fix-up (compute pass 2026-12, B9b): the server keeps the last write it receives, so the
 * client keeps the order; the leave prompt shows wherever an answer is not confirmed stored;
 * keepalive bodies stay under the browsers' shared quota; a keepalive that never settles does not
 * hang a submit; a rate-limited save is retried.
 */
describe("createAutosaver keeps the order and the prompt on leaving", () => {
  type Pending = {
    itemId: string;
    choice: string;
    keepalive: boolean;
    resolve: (result: SaveResult) => void;
  };

  /** Every save waits until the test answers it. */
  function manual(options: { sizeOf?: (itemId: string, response: Answer) => number } = {}) {
    const pending: Pending[] = [];
    const sent: [string, string, boolean][] = [];
    const statuses: SaveStatus[] = [];
    const saver = createAutosaver<Answer>({
      save: (itemId, response, { keepalive }) => {
        sent.push([itemId, response.choice, keepalive]);
        return new Promise<SaveResult>((resolve) => {
          pending.push({ itemId, choice: response.choice, keepalive, resolve });
        });
      },
      onStatus: (status) => statuses.push(status),
      ...options,
    });
    /** Answers the oldest unanswered save. */
    const answer = (result: SaveResult = { ok: true }) => pending.shift()?.resolve(result);
    const onTheWay = (itemId: string) => pending.filter((each) => each.itemId === itemId).length;
    return { saver, pending, sent, statuses, answer, onTheWay };
  }

  const FAILED: SaveResult = { ok: false, refusal: "failed", final: false };

  it("on a leave while an ordinary save is in flight, sends the newer value only after it", async () => {
    const { saver, sent, answer, onTheWay, statuses } = manual();
    saver.change("item-1", { choice: "old" });
    await vi.advanceTimersByTimeAsync(AUTOSAVE_PAUSE_MS);
    expect(sent).toEqual([["item-1", "old", false]]);
    saver.change("item-1", { choice: "new" });
    saver.leave();
    // Nothing more for item-1 while its save is on its way.
    expect(onTheWay("item-1")).toBe(1);
    expect(sent).toHaveLength(1);
    answer();
    await vi.advanceTimersByTimeAsync(0);
    // The newer value follows at once, with keepalive: the page is away.
    expect(sent).toEqual([
      ["item-1", "old", false],
      ["item-1", "new", true],
    ]);
    expect(onTheWay("item-1")).toBe(1);
    expect(statuses.at(-1)).toBe("saving");
    answer();
    await vi.advanceTimersByTimeAsync(0);
    expect(statuses.at(-1)).toBe("saved");
    expect(saver.hasUnsaved()).toBe(false);
  });

  it("does not put a failed older send back over the newer value", async () => {
    const { saver, sent, answer } = manual();
    saver.change("item-1", { choice: "old" });
    await vi.advanceTimersByTimeAsync(AUTOSAVE_PAUSE_MS);
    saver.change("item-1", { choice: "new" });
    saver.leave();
    answer(FAILED);
    await vi.advanceTimersByTimeAsync(0);
    // The newer value was waiting, so the old one is dropped; the retry sends the newer one only.
    saver.resume();
    await vi.advanceTimersByTimeAsync(2000);
    expect(sent).toEqual([
      ["item-1", "old", false],
      ["item-1", "new", false],
    ]);
    answer();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sent).toHaveLength(2);
  });

  it("drops a failed older send once a newer one for the item has gone out", async () => {
    const { saver, sent, answer, pending } = manual();
    saver.change("item-1", { choice: "old" });
    saver.leave();
    // The page is restored and the keepalive never settles: given up on, sent again.
    saver.resume();
    await vi.advanceTimersByTimeAsync(5000);
    saver.change("item-1", { choice: "new" });
    await vi.advanceTimersByTimeAsync(0);
    expect(sent.map(([, choice]) => choice)).toEqual(["old", "old"]);
    // The resend is on its way; "new" waits for it, then follows.
    pending[1]?.resolve({ ok: true });
    pending.splice(1, 1);
    await vi.advanceTimersByTimeAsync(0);
    expect(sent.at(-1)).toEqual(["item-1", "new", false]);
    // The stale first send fails late: nothing is put back.
    answer(FAILED);
    answer();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sent).toHaveLength(3);
    expect(saver.hasUnsaved()).toBe(false);
  });

  it("counts a keepalive send as not stored: the prompt shows until it is confirmed", async () => {
    const { saver, answer } = manual();
    saver.change("item-1", { choice: "a" });
    saver.leave();
    expect(saver.hasUnsaved()).toBe(true);
    answer();
    await vi.advanceTimersByTimeAsync(0);
    expect(saver.hasUnsaved()).toBe(false);
  });

  it("on a leave while offline, keeps the answers unsaved and the prompt up, and retries on return", async () => {
    let online = false;
    const sent: [string, boolean][] = [];
    const statuses: SaveStatus[] = [];
    const saver = createAutosaver<Answer>({
      save: async (itemId, response, { keepalive }) => {
        sent.push([response.choice, keepalive]);
        if (!online) throw new TypeError("Failed to fetch");
        return { ok: true };
      },
      onStatus: (status) => statuses.push(status),
    });
    saver.change("item-1", { choice: "a" });
    saver.change("item-2", { choice: "b" });
    saver.leave();
    await vi.advanceTimersByTimeAsync(0);
    expect(statuses.at(-1)).toBe("retrying");
    expect(saver.hasUnsaved()).toBe(true);
    // The student stays, and comes back online.
    saver.resume();
    online = true;
    await vi.advanceTimersByTimeAsync(2000);
    expect(sent).toEqual([
      ["a", true],
      ["b", true],
      ["a", false],
      ["b", false],
    ]);
    expect(statuses.at(-1)).toBe("saved");
    expect(saver.hasUnsaved()).toBe(false);
  });

  it("keeps several large answers on leave under the keepalive budget", async () => {
    const { saver, sent, answer } = manual({ sizeOf: () => 25_000 });
    for (const itemId of ["item-1", "item-2", "item-3", "item-4"]) {
      saver.change(itemId, { choice: itemId });
    }
    saver.leave();
    // 25 kB each: two fit under 60 kB with keepalive, the rest go as ordinary requests.
    expect(sent.map(([, , keepalive]) => keepalive)).toEqual([true, true, false, false]);
    expect(saver.hasUnsaved()).toBe(true);
    // Once one keepalive settles, its bytes are free for the next.
    answer();
    await vi.advanceTimersByTimeAsync(0);
    saver.change("item-5", { choice: "item-5" });
    saver.leave();
    expect(sent.at(-1)).toEqual(["item-5", "item-5", true]);
    expect(KEEPALIVE_BUDGET_BYTES).toBe(60_000);
  });

  it("does not hang a submit on a keepalive that never settles", async () => {
    const { saver, sent, pending } = manual();
    saver.change("item-1", { choice: "a" });
    saver.leave();
    // Frozen, then restored from the back-forward cache: the keepalive never answers.
    saver.resume();
    let result: boolean | null = null;
    void saver.flush().then((value) => {
      result = value;
    });
    await vi.advanceTimersByTimeAsync(KEEPALIVE_STALE_MS - 1);
    expect(result).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    // Taken as failed and sent again as an ordinary request.
    expect(sent).toEqual([
      ["item-1", "a", true],
      ["item-1", "a", false],
    ]);
    pending[1]?.resolve({ ok: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(result).toBe(true);
  });

  it("does not give up on a keepalive while the page is still away", async () => {
    const { saver, sent, answer } = manual();
    saver.change("item-1", { choice: "a" });
    saver.leave();
    await vi.advanceTimersByTimeAsync(KEEPALIVE_STALE_MS * 3);
    expect(sent).toHaveLength(1);
    // Back: it has gone stale, so it is sent again at once.
    saver.resume();
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toHaveLength(2);
    answer();
    answer();
    await vi.advanceTimersByTimeAsync(0);
    expect(saver.hasUnsaved()).toBe(false);
  });

  it("keeps a rate-limited save queued and retries it", async () => {
    const { saver, sent, statuses, answer } = manual();
    saver.change("item-1", { choice: "a" });
    saver.leave();
    answer({ ok: false, refusal: "rate_limited", final: false });
    await vi.advanceTimersByTimeAsync(0);
    expect(statuses.at(-1)).toBe("retrying");
    expect(saver.hasUnsaved()).toBe(true);
    saver.resume();
    await vi.advanceTimersByTimeAsync(2000);
    expect(sent).toEqual([
      ["item-1", "a", true],
      ["item-1", "a", false],
    ]);
    answer();
    await vi.advanceTimersByTimeAsync(0);
    expect(statuses.at(-1)).toBe("saved");
  });
});
