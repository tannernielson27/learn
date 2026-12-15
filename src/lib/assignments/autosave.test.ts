import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AUTOSAVE_PAUSE_MS,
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
