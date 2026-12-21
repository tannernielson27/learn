import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PARTICIPANT_COOKIE, formatParticipantToken } from "@/lib/live/participantToken";
import {
  CONFORMANCE_CORRECT,
  CONFORMANCE_ITEMS,
  CONFORMANCE_WRONG,
} from "@/lib/live/roomConformance";
import type { SessionMode } from "@/lib/live";
import type { Item } from "@/lib/ngn/schemas";
import { participantFromCookie } from "./routeDeps";
import {
  forgetMissingSubmitFunction,
  submitSessionResponse,
  type SubmitRouteDeps,
} from "./submitRoute";
import { createFakeClient, type FakeSessionRow } from "./testing/fakeSupabase";
import { createFakeRoom, type FakeRoom } from "./testing/supabaseRoom";

/**
 * `POST /api/live/submit` on `begin_live_submission` (20261215020000_live_submit_begin.sql): what
 * one answer costs the database, and that every refusal is the one the route gave when it made
 * four calls.
 *
 * Driven against the real handler over the fake database (`testing/fakeSupabase.ts`), which keeps
 * a list of every request it was sent, so the counts are of calls made. The four-call route is
 * still in the handler, as the fallback for a database the migration has not reached, so "as
 * before" is checked by running each case both ways on a fresh room and comparing the bytes.
 */

const [FIRST, SECOND] = CONFORMANCE_ITEMS as [Item, Item, Item];
const URL_SUBMIT = "http://live.test/api/live/submit";

interface Room {
  live: FakeRoom;
  session: FakeSessionRow;
  /** Ada's participant id. */
  ada: string;
}

/** A started room with Ada in it, on the first item, nobody having answered. */
async function startedRoom(mode: SessionMode = "instructor_paced"): Promise<Room> {
  const live = createFakeRoom({
    items: CONFORMANCE_ITEMS,
    code: "LEARN7",
    sessionId: "00000000-0000-0000-0000-000000001215",
    mode,
  });
  const host = live.host();
  await host.open();
  const joined = await live.participant().join(live.code, { displayName: "Ada Lovelace" });
  await host.start();
  await live.settle();
  const session = live.stack.sessions[0];
  if (!session) throw new Error("no session");
  return { live, session, ada: joined.participantId };
}

function depsFor(live: FakeRoom, now?: () => number): SubmitRouteDeps {
  const service = createFakeClient(live.stack, { role: "service" });
  return {
    verify: participantFromCookie(service),
    service,
    ...(now === undefined ? {} : { now }),
  };
}

interface Asked {
  body?: unknown;
  /** Another secret than the one Ada's join left. */
  secret?: string;
  /** No participant cookie at all. */
  noCookie?: boolean;
}

function submitRequest(room: Room, asked: Asked): Request {
  const held = room.live.stack.participants.find((row) => row.id === room.ada);
  if (!held) throw new Error("no participant");
  const token = formatParticipantToken({
    sessionId: held.session_id,
    participantId: held.id,
    secret: asked.secret ?? held.rejoin_secret,
  });
  const body = asked.body ?? { itemId: FIRST.id, response: CONFORMANCE_CORRECT };
  return new Request(URL_SUBMIT, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(asked.noCookie ? {} : { cookie: `${PARTICIPANT_COOKIE}=${token}` }),
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

/** One submit, and the requests the database was sent for it. */
async function submitOnce(
  room: Room,
  asked: Asked = {},
  deps: SubmitRouteDeps = depsFor(room.live),
): Promise<{ status: number; body: Record<string, unknown>; calls: string[] }> {
  const from = room.live.stack.roundTrips.length;
  const response = await submitSessionResponse(submitRequest(room, asked), deps);
  return {
    status: response.status,
    body: (await response.json()) as Record<string, unknown>,
    calls: room.live.stack.roundTrips.slice(from),
  };
}

beforeEach(() => {
  forgetMissingSubmitFunction();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("what one submit costs the database", () => {
  // Before this change, counted on `main` with this same counter: four calls in a row.
  const BEFORE = [
    "rpc:resume_participant",
    "rpc:begin_session_submission",
    "select:items",
    "rpc:record_session_response",
  ];
  const AFTER = ["rpc:begin_live_submission", "rpc:record_session_response"];

  it("is two round trips on begin_live_submission", async () => {
    const room = await startedRoom();
    const { status, calls } = await submitOnce(room);
    expect(status).toBe(200);
    expect(calls).toEqual(AFTER);
  });

  it("is two for a student-paced set too", async () => {
    const room = await startedRoom("student_paced");
    const { status, calls } = await submitOnce(room, {
      body: { itemId: SECOND.id, response: CONFORMANCE_CORRECT, position: 2 },
    });
    expect(status).toBe(200);
    expect(calls).toEqual(AFTER);
  });

  it("is the four it was against a database the migration has not reached", async () => {
    const room = await startedRoom();
    room.live.stack.beforeSubmitMigration = true;
    const deps = depsFor(room.live);
    // The first call finds out; the steady state is what is counted.
    await submitOnce(room, { body: { itemId: "nothing", response: {} } }, deps);
    const { status, calls } = await submitOnce(room, {}, deps);
    expect(status).toBe(200);
    expect(calls).toEqual(BEFORE);
  });

  it("finds out once that the function is missing, then not again for a minute", async () => {
    const room = await startedRoom();
    room.live.stack.beforeSubmitMigration = true;
    let now = 1_000_000;
    const deps = depsFor(room.live, () => now);
    const first = await submitOnce(room, {}, deps);
    expect(first.status).toBe(200);
    expect(first.calls).toEqual(["rpc:begin_live_submission", ...BEFORE]);

    now += 59_000;
    const second = await submitOnce(room, {}, deps);
    expect(second.calls).toEqual(BEFORE.slice(0, 3).concat("rpc:record_session_response"));

    room.live.stack.beforeSubmitMigration = false;
    now += 2_000;
    const third = await submitOnce(room, {}, deps);
    expect(third.calls).toEqual(AFTER);
  });

  it("writes the same answer and marks both ways", async () => {
    const one = await startedRoom();
    const two = await startedRoom();
    two.live.stack.beforeSubmitMigration = true;
    await submitOnce(one, { body: { itemId: FIRST.id, response: CONFORMANCE_WRONG } });
    await submitOnce(two, { body: { itemId: FIRST.id, response: CONFORMANCE_WRONG } });
    const strip = (row: { submitted_at: string }) => ({ ...row, submitted_at: "" });
    expect(one.live.stack.responses.map(strip)).toEqual(two.live.stack.responses.map(strip));
    expect(one.live.stack.responses).toHaveLength(1);
  });
});

/**
 * Every refusal, run once on `begin_live_submission` and once on the four calls it replaced, each
 * on a fresh room set up the same way. The status and the body must be the same both ways, and
 * the same as written here.
 */
describe("every refusal is the one it was", () => {
  interface Case {
    name: string;
    mode?: SessionMode;
    setUp?: (room: Room) => Promise<void> | void;
    asked?: Asked;
    status: number;
    refusal?: string;
    error?: string;
  }

  const cases: Case[] = [
    {
      name: "a wrong secret",
      asked: { secret: "cd".repeat(24) },
      status: 401,
      refusal: "not_joined",
    },
    {
      name: "no participant cookie",
      asked: { noCookie: true },
      status: 401,
      refusal: "not_joined",
    },
    {
      name: "a wrong secret with an unreadable body: still 401, not 400",
      asked: { secret: "cd".repeat(24), body: "{oops" },
      status: 401,
      refusal: "not_joined",
    },
    { name: "an unreadable body", asked: { body: "{oops" }, status: 400, refusal: "malformed" },
    {
      name: "a place in the set that is not a whole number",
      asked: { body: { itemId: FIRST.id, response: {}, position: 1.5 } },
      status: 400,
      refusal: "malformed",
    },
    {
      name: "an ended session",
      setUp: ({ live, session }) => {
        live.stack.updateSession(session.id, { status: "ended" });
      },
      status: 409,
      refusal: "not_open",
    },
    {
      name: "a paused session",
      setUp: ({ live, session }) => {
        live.stack.updateSession(session.id, { status: "paused" });
      },
      status: 409,
      refusal: "paused",
    },
    {
      name: "a revealed item",
      setUp: ({ live, session }) => {
        live.stack.updateSession(session.id, { reveal: true });
      },
      status: 409,
      refusal: "already_revealed",
    },
    {
      name: "an item whose time is up",
      setUp: ({ live, session }) => {
        session.item_ends_at = new Date(live.stack.peek() - 60_000).toISOString();
      },
      status: 409,
      refusal: "time_up",
    },
    {
      name: "an item the room is not on",
      asked: { body: { itemId: SECOND.id, response: CONFORMANCE_CORRECT } },
      status: 409,
      refusal: "wrong_item",
    },
    {
      name: "a position outside a student-paced set",
      mode: "student_paced",
      asked: { body: { itemId: FIRST.id, response: CONFORMANCE_CORRECT, position: 9 } },
      status: 409,
      refusal: "wrong_item",
    },
    {
      name: "an item already answered",
      setUp: async (room) => {
        await submitOnce(room);
      },
      status: 409,
      refusal: "already_answered",
    },
    {
      name: "a spent rate limit",
      setUp: ({ live, ada }) => {
        live.stack.submitLimited.add(ada);
      },
      status: 429,
      refusal: "rate_limited",
    },
    {
      name: "an item row that is gone",
      setUp: ({ live, session }) => {
        const gone = live.stack.items.findIndex((row) => row.id === session.item_set[0]);
        live.stack.items.splice(gone, 1);
      },
      status: 409,
      error: "This question has a problem and cannot be shown.",
    },
    {
      name: "an answer of the wrong type",
      asked: { body: { itemId: FIRST.id, response: { type: "bowtie" } } },
      status: 400,
      refusal: "wrong_type",
    },
  ];

  async function run(c: Case, beforeMigration: boolean) {
    const room = await startedRoom(c.mode);
    await c.setUp?.(room);
    // What the move sets off on the host and the phone (their reads of the room) is theirs, not
    // the submit's: it lands before the submit is counted.
    await room.live.settle();
    room.live.stack.beforeSubmitMigration = beforeMigration;
    return submitOnce(room, c.asked);
  }

  it.each(cases)("$name", async (c) => {
    const now = await run(c, false);
    const before = await run(c, true);
    expect(now.status).toBe(c.status);
    if (c.refusal !== undefined) expect(now.body.refusal).toBe(c.refusal);
    if (c.error !== undefined) expect(now.body.error).toBe(c.error);
    expect({ status: now.status, body: now.body }).toEqual({
      status: before.status,
      body: before.body,
    });
    // Never more than the two round trips, whatever the refusal.
    expect(now.calls.length).toBeLessThanOrEqual(2);
  });

  it("a database that does not answer is a 503 both ways", async () => {
    const one = await startedRoom();
    one.live.stack.unreachable.add("rpc:begin_live_submission");
    const two = await startedRoom();
    two.live.stack.beforeSubmitMigration = true;
    two.live.stack.unreachable.add("rpc:resume_participant");
    const now = await submitOnce(one);
    const before = await submitOnce(two);
    expect(now.status).toBe(503);
    expect({ status: now.status, body: now.body }).toEqual({
      status: before.status,
      body: before.body,
    });
  });

  it("nothing it answers carries the key", async () => {
    const room = await startedRoom();
    const response = await submitSessionResponse(submitRequest(room, {}), depsFor(room.live));
    const text = await response.text();
    expect(Object.keys(JSON.parse(text) as object).sort()).toEqual(["itemId", "submittedAt"]);
    expect(text).not.toContain("correctOptionId");
  });
});
