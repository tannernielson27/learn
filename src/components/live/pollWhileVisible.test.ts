import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { askUntilLanded, pollOrAskOnce, pollWhileVisible } from "./pollWhileVisible";

const INTERVAL = 3_000;

let visibility: DocumentVisibilityState = "visible";
const setVisibility = (next: DocumentVisibilityState) => {
  visibility = next;
  document.dispatchEvent(new Event("visibilitychange"));
};

beforeEach(() => {
  visibility = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("pollWhileVisible (#323)", () => {
  it("asks at once and then on the cadence while the tab is visible", () => {
    const ask = vi.fn();
    const stop = pollWhileVisible(ask, INTERVAL);
    expect(ask).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(INTERVAL - 1);
    expect(ask).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(ask).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(60_000);
    expect(ask).toHaveBeenCalledTimes(22);
    stop();
  });

  it("asks for nothing while the tab is hidden", () => {
    const ask = vi.fn();
    const stop = pollWhileVisible(ask, INTERVAL);
    vi.advanceTimersByTime(1_000);
    setVisibility("hidden");
    ask.mockClear();
    vi.advanceTimersByTime(60_000);
    expect(ask).not.toHaveBeenCalled();
    stop();
  });

  it("asks once at once when the tab comes back, then resumes the cadence", () => {
    const ask = vi.fn();
    const stop = pollWhileVisible(ask, INTERVAL);
    vi.advanceTimersByTime(1_000);
    setVisibility("hidden");
    vi.advanceTimersByTime(60_000);
    ask.mockClear();
    setVisibility("visible");
    expect(ask).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(INTERVAL - 1);
    expect(ask).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(ask).toHaveBeenCalledTimes(2);
    stop();
  });

  it("does not ask twice or start a second timer on a repeated visible event", () => {
    const ask = vi.fn();
    const stop = pollWhileVisible(ask, INTERVAL);
    setVisibility("visible");
    setVisibility("visible");
    expect(ask).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(INTERVAL);
    expect(ask).toHaveBeenCalledTimes(2);
    stop();
  });

  it("waits for the tab to be visible when it starts hidden", () => {
    visibility = "hidden";
    const ask = vi.fn();
    const stop = pollWhileVisible(ask, INTERVAL);
    vi.advanceTimersByTime(60_000);
    expect(ask).not.toHaveBeenCalled();
    setVisibility("visible");
    expect(ask).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(INTERVAL);
    expect(ask).toHaveBeenCalledTimes(2);
    stop();
  });

  it("stops the timer and the listener when stopped", () => {
    const ask = vi.fn();
    const remove = vi.spyOn(document, "removeEventListener");
    const stop = pollWhileVisible(ask, INTERVAL);
    stop();
    expect(remove).toHaveBeenCalledWith("visibilitychange", expect.any(Function));
    expect(vi.getTimerCount()).toBe(0);
    ask.mockClear();
    vi.advanceTimersByTime(60_000);
    setVisibility("hidden");
    setVisibility("visible");
    expect(ask).not.toHaveBeenCalled();
  });

  it("stops cleanly while hidden, leaving no timer and no listener", () => {
    const ask = vi.fn();
    const stop = pollWhileVisible(ask, INTERVAL);
    setVisibility("hidden");
    stop();
    ask.mockClear();
    setVisibility("visible");
    vi.advanceTimersByTime(60_000);
    expect(ask).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("leaves the callers' guard in charge: a resolve after hide and stop sets nothing", async () => {
    // The shape every host poll uses: `watching` drops on cleanup, so an ask still in flight when
    // the effect is cleaned up (unmount or a dependency change) cannot set state afterwards.
    let settle: (value: number) => void = () => {};
    const set = vi.fn();
    let watching = true;
    const ask = () => {
      void new Promise<number>((resolve) => {
        settle = resolve;
      }).then((value) => {
        if (watching) set(value);
      });
    };
    const stop = pollWhileVisible(ask, INTERVAL);
    setVisibility("hidden");
    watching = false;
    stop();
    settle(1);
    await Promise.resolve();
    await Promise.resolve();
    expect(set).not.toHaveBeenCalled();
  });
});

describe("askUntilLanded (compute pass 2026-12)", () => {
  /** Lets the asks' promises settle under fake timers. */
  const settle = () => vi.advanceTimersByTimeAsync(0);

  it("asks once at once and, once that lands, never again", async () => {
    const ask = vi.fn(async () => true);
    const stop = askUntilLanded(ask, INTERVAL);
    expect(ask).toHaveBeenCalledTimes(1);
    await settle();
    await vi.advanceTimersByTimeAsync(60_000);
    setVisibility("hidden");
    setVisibility("visible");
    expect(ask).toHaveBeenCalledTimes(1);
    stop();
  });

  it("asks again on the cadence after an ask that fails or rejects, until one lands (#726)", async () => {
    const answers = [false, "reject", true] as const;
    let call = 0;
    const ask = vi.fn(async () => {
      const answer = answers[call++];
      if (answer === "reject") throw new Error("network down");
      return answer ?? true;
    });
    const stop = askUntilLanded(ask, INTERVAL);
    await settle();
    expect(ask).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(INTERVAL);
    expect(ask).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(INTERVAL);
    expect(ask).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(ask).toHaveBeenCalledTimes(3);
    stop();
  });

  it("does not ask again while an ask is still out", async () => {
    let land: (landed: boolean) => void = () => {};
    const ask = vi.fn(() => new Promise<boolean>((resolve) => (land = resolve)));
    const stop = askUntilLanded(ask, INTERVAL);
    await vi.advanceTimersByTimeAsync(INTERVAL * 3);
    expect(ask).toHaveBeenCalledTimes(1);
    land(true);
    await vi.advanceTimersByTimeAsync(INTERVAL * 3);
    expect(ask).toHaveBeenCalledTimes(1);
    stop();
  });

  it("waits for a hidden tab to be shown, then asks", async () => {
    setVisibility("hidden");
    const ask = vi.fn(async () => true);
    const stop = askUntilLanded(ask, INTERVAL);
    expect(ask).not.toHaveBeenCalled();
    setVisibility("visible");
    await settle();
    setVisibility("hidden");
    setVisibility("visible");
    expect(ask).toHaveBeenCalledTimes(1);
    stop();
  });

  it("asks nothing once stopped", async () => {
    const ask = vi.fn(async () => false);
    askUntilLanded(ask, INTERVAL)();
    await vi.advanceTimersByTimeAsync(INTERVAL * 3);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("is the poll or the ask until it lands, as told", async () => {
    const polled = vi.fn(async () => true);
    const once = vi.fn(async () => true);
    const stopPolled = pollOrAskOnce(polled, INTERVAL, true);
    const stopOnce = pollOrAskOnce(once, INTERVAL, false);
    await vi.advanceTimersByTimeAsync(INTERVAL * 3);
    expect(polled).toHaveBeenCalledTimes(4);
    expect(once).toHaveBeenCalledTimes(1);
    stopPolled();
    stopOnce();
  });
});
