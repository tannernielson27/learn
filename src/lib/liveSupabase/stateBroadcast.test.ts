import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { CONFORMANCE_CORRECT, CONFORMANCE_ITEMS } from "@/lib/live/roomConformance";
import type { ItemAggregate, LiveSessionState } from "@/lib/live";
import type { Database } from "@/lib/supabase/database.types";
import { createSupabaseHost } from "./hostTransport";
import { createStateOrder, stateVersionOf } from "./participantTransport";
import { createFakeClient } from "./testing/fakeSupabase";
import { createFakeRoom, type FakeRoom } from "./testing/supabaseRoom";

/**
 * Compute pass 2026-12: the room's state reaches phones and host consoles as a broadcast the
 * database sends on each write of `live.session_public_state`
 * (`20261215030000_live_state_broadcast.sql`), and nobody subscribes to `postgres_changes`, so
 * Realtime stops polling the database's change log. The tallies, which a phone may not hear, come
 * with the host's own read of the room instead.
 */

function room(): FakeRoom {
  return createFakeRoom({
    items: CONFORMANCE_ITEMS,
    code: "LEARN7",
    sessionId: "00000000-0000-0000-0000-000000001207",
  });
}

const FIRST = CONFORMANCE_ITEMS[0];

describe("the room's state by broadcast", () => {
  it("makes no `postgres_changes` subscription from a phone or a host console", async () => {
    const live = room();
    const host = live.host();
    await host.open();
    const phone = live.participant();
    await phone.join(live.code, { displayName: "Ada" });
    await live.settle();
    // Before this change: one per phone (the state) and two per console (state and tallies).
    expect(live.stack.changeSubscriptions).toEqual({});
  });

  it("moves every phone and the host with one message per write", async () => {
    const live = room();
    const host = live.host();
    await host.open();
    const hostSaw: LiveSessionState[] = [];
    host.onSessionState((view) => hostSaw.push(view.state));
    const phones = [live.participant(), live.participant()];
    const phoneSaw: LiveSessionState[][] = [[], []];
    for (const [index, phone] of phones.entries()) {
      phone.onSessionState((view) => phoneSaw[index]?.push(view.state));
      await phone.join(live.code, { displayName: `Student ${index + 1}` });
    }
    await live.settle();

    const sent = live.stack.messagesSent;
    await host.start();
    await live.settle();
    expect(live.stack.messagesSent - sent).toBe(1);
    expect(hostSaw.at(-1)).toMatchObject({ status: "running", position: 1 });
    for (const seen of phoneSaw) expect(seen.at(-1)).toMatchObject({ position: 1 });

    await host.pause();
    await live.settle();
    expect(live.stack.messagesSent - sent).toBe(2);
    for (const seen of phoneSaw) expect(seen.at(-1)).toMatchObject({ status: "paused" });
  });

  it("carries the public row and an order number, and nothing a phone may not hold", async () => {
    const live = room();
    const host = live.host();
    await host.open();
    await host.start();
    await host.reveal();
    await live.settle();
    const sent = live.stack.wire.filter((entry) => entry.kind === "channel");
    expect(sent.length).toBeGreaterThan(0);
    const versions = sent.map((entry) => stateVersionOf(JSON.parse(entry.body)));
    // Each later write carries a larger number.
    expect(versions).toEqual([...versions].sort((a, b) => (a ?? 0) - (b ?? 0)));
    expect(new Set(versions).size).toBe(versions.length);
    for (const entry of sent) {
      expect(Object.keys(JSON.parse(entry.body) as object).sort()).toEqual(
        [
          "item_count",
          "item_ends_at",
          "item_position",
          "participant_count",
          "reveal",
          "session_id",
          "status",
          "timer_remaining_ms",
          "timer_seconds",
          "updated_at",
          "version",
        ].sort(),
      );
      expect(entry.body).not.toContain("answerKey");
      expect(entry.body).not.toContain("full_marks");
    }
  });
});

describe("the host's tallies, read with the room", () => {
  it("costs one select of the session's tallies per state change, and nothing per answer", async () => {
    const live = room();
    const host = live.host();
    await host.open();
    await host.start();
    await live.settle();
    const ada = live.participant();
    await ada.join(live.code, { displayName: "Ada" });
    await ada.submit(FIRST?.id ?? "", CONFORMANCE_CORRECT);
    await live.settle();

    const from = live.stack.roundTrips.length;
    await host.reveal();
    await live.settle();
    const made = live.stack.roundTrips.slice(from);
    expect(made.filter((label) => label === "select:session_item_aggregates")).toHaveLength(1);
  });

  it("tells the console each tally the trigger writes once, and none it found on opening", async () => {
    const live = room();
    const first = live.host();
    await first.open();
    await first.start();
    const ada = live.participant();
    await ada.join(live.code, { displayName: "Ada" });
    await ada.submit(FIRST?.id ?? "", CONFORMANCE_CORRECT);
    await first.advance();
    await live.settle();
    expect(live.stack.aggregates).toHaveLength(1);

    // A second window opens with item 1's tally already written: that one is its snapshot's.
    const second = live.host();
    const seen: ItemAggregate[] = [];
    second.onAggregate((aggregate) => seen.push(aggregate));
    await second.open();
    await live.settle();
    expect(seen).toEqual([]);

    await first.reveal();
    await live.settle();
    expect(seen.map((tally) => tally.position)).toEqual([2]);
  });

  it("takes the maximum of an unanswered item it has just left from that item", async () => {
    const live = room();
    const host = live.host();
    const seen: ItemAggregate[] = [];
    host.onAggregate((aggregate) => seen.push(aggregate));
    await host.open();
    await host.start();
    await live.settle();
    await host.advance();
    await live.settle();
    expect(seen).toEqual([expect.objectContaining({ position: 1, responded: 0, maxPoints: 1 })]);
  });

  it("drops a state broadcast older than one it has taken: no read of the room for it", async () => {
    const live = room();
    const client = createFakeClient(live.stack, { role: "authenticated", orgId: live.orgId });
    let hear: (message: { payload: unknown }) => void = () => {};
    const watched = {
      ...client,
      channel(topic: string, options: unknown) {
        const channel = (
          client.channel as unknown as (
            t: string,
            o: unknown,
          ) => {
            on: (type: string, filter: unknown, listener: (message: never) => void) => unknown;
          }
        )(topic, options);
        const on = channel.on.bind(channel);
        channel.on = (type, filter, listener) => {
          if (type === "broadcast") hear = listener as unknown as typeof hear;
          return on(type, filter, listener);
        };
        return channel;
      },
    } as unknown as SupabaseClient<Database>;
    const host = createSupabaseHost({ client: watched, sessionId: live.sessionId });
    await host.open();
    await live.settle();

    const row = { ...live.stack.publicState[0], status: "paused" };
    hear({ payload: { ...row, version: 1_000 } });
    await live.settle();
    const from = live.stack.roundTrips.length;
    hear({ payload: { ...row, status: "running", version: 999 } });
    await live.settle();
    expect(live.stack.roundTrips.slice(from)).toEqual([]);
  });
});

describe("createStateOrder", () => {
  it("takes a growing version, drops one not above the last, and takes a payload without one", () => {
    const order = createStateOrder();
    expect(order.take({ version: 3 })).toBe(true);
    expect(order.take({ version: 3 })).toBe(false);
    expect(order.take({ version: 2 })).toBe(false);
    expect(order.take({ version: 4 })).toBe(true);
    expect(order.take({ status: "running" })).toBe(true);
    expect(order.take(null)).toBe(true);
    order.reset();
    expect(order.take({ version: 1 })).toBe(true);
  });

  it("reads only a finite number as a version", () => {
    expect(stateVersionOf({ version: 7 })).toBe(7);
    expect(stateVersionOf({ version: "7" })).toBeNull();
    expect(stateVersionOf({ version: Number.NaN })).toBeNull();
    expect(stateVersionOf("nonsense")).toBeNull();
  });
});
