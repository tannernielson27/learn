import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CONFORMANCE_CORRECT, CONFORMANCE_ITEMS } from "@/lib/live/roomConformance";
import { createSupabaseHost } from "@/lib/liveSupabase/hostTransport";
import { createFakeClient } from "@/lib/liveSupabase/testing/fakeSupabase";
import { createFakeRoom, type FakeRoom } from "@/lib/liveSupabase/testing/supabaseRoom";
import type { Item } from "@/lib/ngn/schemas";
import { HostLobby } from "./HostLobby";

/**
 * The compute pass (2026-12): how many Data API requests one control window makes in a minute of
 * polling, at the real three-second tally cadence, over the real Supabase adapter and the fake
 * stack. Counted from the stack's own request log, so a read shared between two polls counts once.
 */

const SESSION_ID = "00000000-0000-4000-8000-00000000c0de";
const CODE = "AJ4K7P";
/**
 * In the database an item's content carries its own row id (every import and duplicate writes
 * it), so the console never mistakes the item it holds for another. The fake room numbers its
 * rows the same way `createFakeRoom` does, and the items here say so.
 */
const ITEMS: Item[] = CONFORMANCE_ITEMS.map((item, index) => ({
  ...item,
  id: `00000000-0000-0000-0000-${String(index + 1).padStart(12, "0")}`,
}));
const [FIRST] = ITEMS as [Item, ...Item[]];

/** The real interval: the count is per minute at the cadence a teacher's console runs at. */
const TICK_MS = 3_000;

async function setup(watch?: (client: ReturnType<typeof createFakeClient>) => void, ended = false) {
  const live: FakeRoom = createFakeRoom({ items: ITEMS, code: CODE, sessionId: SESSION_ID });
  if (ended) {
    const row = live.stack.sessions[0]!;
    row.status = "ended";
    row.closed_at = live.stack.now();
  }
  const initial = await live.currentState();
  const client = createFakeClient(live.stack, { role: "authenticated", orgId: live.orgId });
  watch?.(client);
  render(
    <HostLobby
      sessionId={SESSION_ID}
      title="Cardiac basics"
      code={live.code}
      studentUrl={`https://learn.test/join/${CODE}`}
      qrCode={null}
      initial={initial}
      connect={() => createSupabaseHost({ client, sessionId: SESSION_ID, countRefreshMs: 0 })}
      tallyIntervalMs={TICK_MS}
    />,
  );
  return live;
}

/** Lets every in-flight read land, then empties the request log. */
async function quiet(live: FakeRoom) {
  await act(async () => {
    await live.settle();
  });
  live.stack.roundTrips.length = 0;
}

/** One minute of the console polling, with every read it starts allowed to land. */
async function aMinute(live: FakeRoom): Promise<Record<string, number>> {
  await quiet(live);
  for (let tick = 0; tick < 60_000 / TICK_MS; tick += 1) {
    await act(async () => {
      vi.advanceTimersByTime(TICK_MS);
      await live.settle();
    });
  }
  const counts: Record<string, number> = {};
  for (const label of live.stack.roundTrips) counts[label] = (counts[label] ?? 0) + 1;
  return counts;
}

const total = (counts: Record<string, number>) =>
  Object.values(counts).reduce((sum, count) => sum + count, 0);

afterEach(() => {
  vi.useRealTimers();
});

describe("the control window's reads per minute (compute pass 2026-12)", () => {
  it("while collecting answers: one shared answers read and one participants read a tick", async () => {
    // Only the poll's own clock is faked: the fake stack settles on real timeouts.
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const live = await setup();
    const ada = live.participant();
    await act(async () => {
      await ada.join(live.code, { displayName: "Ada" });
      await live.settle();
    });
    await act(async () => {
      screen.getByRole("button", { name: "Start" }).click();
      await live.settle();
    });
    await waitFor(() => expect(screen.getByTestId("not-answered-list")).toHaveTextContent("Ada"));
    await act(async () => {
      await ada.submit(FIRST.id, CONFORMANCE_CORRECT);
      await live.settle();
    });

    const counts = await aMinute(live);
    expect(counts).toEqual({ "select:session_responses": 20, "select:participants": 20 });
    expect(total(counts)).toBe(40);
    expect(screen.getByTestId("answer-count")).toHaveTextContent("1 of 1 answered");
  });

  it("while the answer is showing: nothing after the one final ask", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const live = await setup();
    const ada = live.participant();
    await act(async () => {
      await ada.join(live.code, { displayName: "Ada" });
      await live.settle();
    });
    await act(async () => {
      screen.getByRole("button", { name: "Start" }).click();
      await live.settle();
    });
    await act(async () => {
      await ada.submit(FIRST.id, CONFORMANCE_CORRECT);
      await live.settle();
    });
    await act(async () => {
      screen.getByRole("button", { name: "Show answer" }).click();
      await live.settle();
    });
    await waitFor(() => expect(screen.queryByTestId("not-answered-list")).toBeNull());
    expect(screen.getByTestId("answer-count")).toHaveTextContent("1 of 1 answered");

    const counts = await aMinute(live);
    expect(total(counts)).toBe(0);
    expect(screen.getByTestId("answer-count")).toHaveTextContent("1 of 1 answered");

    // Someone who joins now is still counted in "of N", as the next poll would have counted them.
    const bo = live.participant();
    await act(async () => {
      await bo.join(live.code, { displayName: "Bo" });
      await live.settle();
    });
    await waitFor(() =>
      expect(screen.getByTestId("answer-count")).toHaveTextContent("1 of 2 answered"),
    );
  });

  it("while paused: nothing after the one final ask", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const live = await setup();
    const ada = live.participant();
    await act(async () => {
      await ada.join(live.code, { displayName: "Ada" });
      await live.settle();
    });
    await act(async () => {
      screen.getByRole("button", { name: "Start" }).click();
      await live.settle();
    });
    await act(async () => {
      await ada.submit(FIRST.id, CONFORMANCE_CORRECT);
      await live.settle();
    });
    await act(async () => {
      screen.getByRole("button", { name: "Pause" }).click();
      await live.settle();
    });
    await waitFor(() => expect(screen.getByRole("button", { name: "Resume" })).toBeEnabled());

    const counts = await aMinute(live);
    expect(total(counts)).toBe(0);
    expect(screen.getByTestId("answer-count")).toHaveTextContent("1 of 1 answered");
  });
});

/** Makes every read of the answers fail (an error answer) while `down` is set. */
function breakableAnswers(client: ReturnType<typeof createFakeClient>) {
  const network = { down: false };
  const from = client.from.bind(client);
  client.from = ((table: string) => {
    const query = from(table as "session_responses");
    if (table !== "session_responses") return query;
    return {
      ...query,
      select: (columns: string) => {
        if (!network.down) return query.select(columns);
        const failed: { eq: () => typeof failed; then: PromiseLike<unknown>["then"] } = {
          eq: () => failed,
          then: (onFulfilled, onRejected) =>
            Promise.resolve({ data: null, error: { message: "down" } }).then(
              onFulfilled,
              onRejected,
            ),
        };
        return failed;
      },
    };
  }) as typeof client.from;
  return network;
}

/** A started room on item 1 with Ada and Bo in, and Ada's answer counted. */
async function collectingRoom(watch?: (client: ReturnType<typeof createFakeClient>) => void) {
  const live = await setup(watch);
  const ada = live.participant();
  const bo = live.participant();
  await act(async () => {
    await ada.join(live.code, { displayName: "Ada" });
    await bo.join(live.code, { displayName: "Bo" });
    await live.settle();
  });
  await act(async () => {
    screen.getByRole("button", { name: "Start" }).click();
    await live.settle();
  });
  await act(async () => {
    await ada.submit(FIRST.id, CONFORMANCE_CORRECT);
    await live.settle();
    vi.advanceTimersByTime(TICK_MS);
    await live.settle();
  });
  await waitFor(() =>
    expect(screen.getByTestId("answer-count")).toHaveTextContent("1 of 2 answered"),
  );
  return { live, bo };
}

async function pause(live: FakeRoom) {
  await act(async () => {
    screen.getByRole("button", { name: "Pause" }).click();
    await live.settle();
  });
  await waitFor(() => expect(screen.getByRole("button", { name: "Resume" })).toBeEnabled());
}

describe("the final tally after a pause (#726)", () => {
  it("counts an answer that lands just before the pause", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const { live, bo } = await collectingRoom();
    await act(async () => {
      await bo.submit(FIRST.id, CONFORMANCE_CORRECT);
      await live.settle();
    });
    await pause(live);
    await waitFor(() =>
      expect(screen.getByTestId("answer-count")).toHaveTextContent("2 of 2 answered"),
    );
    expect(total(await aMinute(live))).toBe(0);
  });

  it("asks again on the cadence when the final ask fails, and stops once one lands", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    let network = { down: false };
    const { live, bo } = await collectingRoom((client) => {
      network = breakableAnswers(client);
    });
    await act(async () => {
      await bo.submit(FIRST.id, CONFORMANCE_CORRECT);
      await live.settle();
    });
    network.down = true;
    await pause(live);
    await act(async () => {
      await live.settle();
    });
    // The failed ask leaves the count it held rather than a number that was never true.
    expect(screen.getByTestId("answer-count")).toHaveTextContent("1 of 2 answered");

    network.down = false;
    await act(async () => {
      vi.advanceTimersByTime(TICK_MS);
      await live.settle();
    });
    await waitFor(() =>
      expect(screen.getByTestId("answer-count")).toHaveTextContent("2 of 2 answered"),
    );
    // Healed: nothing more until the room moves on.
    expect(total(await aMinute(live))).toBe(0);
  });

  it("polls again at once on resume", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const { live } = await collectingRoom();
    await pause(live);
    await quiet(live);
    await act(async () => {
      screen.getByRole("button", { name: "Resume" }).click();
      await live.settle();
    });
    // No tick has passed: the asks on resume are made at once.
    expect(live.stack.roundTrips).toContain("select:session_responses");
    const counts = await aMinute(live);
    expect(counts).toEqual({ "select:session_responses": 20, "select:participants": 20 });
  });
});

describe("the control window's channel after the end (compute pass 2026-12)", () => {
  it("closes once the session has ended and the end screen is up, and the screen stays", async () => {
    let removed = 0;
    const live = await setup((client) => {
      const remove = client.removeChannel.bind(client);
      client.removeChannel = async (channel) => {
        removed += 1;
        return remove(channel);
      };
    });
    const ada = live.participant();
    await act(async () => {
      await ada.join(live.code, { displayName: "Ada" });
      await live.settle();
    });
    await act(async () => {
      screen.getByRole("button", { name: "Start" }).click();
      await live.settle();
    });
    await waitFor(() => expect(screen.getByTestId("not-answered-list")).toHaveTextContent("Ada"));
    expect(removed).toBe(0);

    await act(async () => {
      screen.getByRole("button", { name: "End live session" }).click();
      await live.settle();
    });
    // The end asks to be confirmed.
    const confirm = screen.queryAllByRole("button", { name: "End live session" }).at(-1);
    if (confirm !== undefined) {
      await act(async () => {
        confirm.click();
        await live.settle();
      });
    }

    await screen.findByText("This live session has ended.");
    await waitFor(() => expect(removed).toBe(1));
    expect(screen.getByText(/1 in this session/)).toBeInTheDocument();
    live.stack.roundTrips.length = 0;
    await act(async () => {
      await live.settle();
    });
    expect(live.stack.roundTrips).toEqual([]);
  });

  it("keeps the channel of a window that opened on a session already ended", async () => {
    let removed = 0;
    const live = await setup((client) => {
      const remove = client.removeChannel.bind(client);
      client.removeChannel = async (channel) => {
        removed += 1;
        return remove(channel);
      };
    }, true);
    await screen.findByText("This live session has ended.");
    await act(async () => {
      await live.settle();
    });
    expect(removed).toBe(0);
  });
});
