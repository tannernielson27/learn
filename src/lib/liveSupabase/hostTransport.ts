/**
 * The host half of the Supabase adapter: a `LiveHostTransport` over Realtime and the Data API.
 *
 * A host *is* signed in, so this side needs no route handler of its own. Every read is the
 * instructor's own, under the row level security #128 and this story's migration set up: the
 * session row (their org), the item with its key (their org), and `session_item_aggregates`
 * (their org, and nobody else's role can read it at all).
 *
 * Moves are ordinary updates to `public.sessions`. They are checked twice on purpose: once here by
 * `applyHostCommand`, the pure reducer #130 wrote, so a console can grey out a button and a
 * refusal carries the code the UI branches on; and once by the `before insert or update` trigger
 * #128 put on the table, which is the one that actually holds, whatever any client believes. The
 * two are written to agree move for move.
 *
 * What this side does *not* do is write aggregates. They are a trigger's job, fired by the same
 * update that moved the room — one row written per item change, never one per submission (ADR
 * 0002). Since the compute pass of 2026-12 they are not sent over the channel either: the topic is
 * one phones can read. The console reads its session's rows over the Data API inside the read it
 * already makes when the room's state changes, which is the only time the trigger writes them.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  LiveSessionError,
  NO_TIMER,
  applyHostCommand,
  chooseTimer,
  clockOffset,
  distributionFor,
  goToItem,
  itemAt,
  pacedState,
  readTimer,
  type HostCommand,
  type TimerCommand,
  type HostSnapshot,
  type ItemAggregate,
  type LiveConnection,
  type LiveHostTransport,
  type LiveSessionState,
  type Participant,
  type SessionMode,
  type SessionProgress,
  type SessionView,
  type Distribution,
  type Unsubscribe,
} from "@/lib/live";
import { maxPoints } from "@/lib/ngn/scoring";
import type { Item } from "@/lib/ngn/schemas";
import type { Database } from "@/lib/supabase/database.types";
import { fromItemRow } from "@/lib/supabase/itemRows";
import { endSession } from "@/lib/supabase/sessions";
import { createCountRefresh } from "./countRefresh";
import { createStateOrder, publicStateFrom, safetyStep } from "./participantTransport";
import { readProgress } from "./progress";
import { rosterFrom, type PresenceEntry } from "./presence";
import { LIVE_STATE_EVENT, liveTopic, presentRealtimeToken } from "./wire";

const ITEM_COLUMNS = "type, cjmm_step, tags, version, content, answer_key, rationale, scoring";

/**
 * Everything the tally, the results panel (#197) and the not-answered list (compute pass 2026-12)
 * are counted from, in one select.
 */
const RESPONSE_COLUMNS = "participant_id, response, points, max_points";

/**
 * How long one read of the answers may serve the *other* asks (#197). The console asks for the
 * tally, the results and who has answered on the same three-second tick, a few milliseconds
 * apart; a second is ample slack for that and well short of the next tick, so one tick's read is
 * never passed off as the next one's.
 */
const SHARE_WINDOW_MS = 1_000;

type ResponseRow = {
  participant_id: string;
  response: unknown;
  points: number;
  max_points: number;
};

/** The asks that are counted from the same rows. */
type Ask = "aggregate" | "results" | "progress";

/** One read of the answers to one item, and which of the two asks it has served. */
interface SharedRead {
  key: string;
  startedAt: number;
  rows: Promise<ResponseRow[] | null>;
  served: Set<Ask>;
}

/** What the console reads of `session_item_aggregates`: the tally, and when it was counted. */
const AGGREGATE_COLUMNS =
  "item_position, item_ref, responded, full_marks, partial_marks, no_marks, mean_points, max_points, computed_at";

type AggregateRow = {
  item_position: number;
  item_ref: string;
  responded: number;
  full_marks: number;
  partial_marks: number;
  no_marks: number;
  mean_points: number;
  max_points: number;
  computed_at?: string;
};

export interface HostTransportOptions {
  /** The instructor's own browser client. Every read below is theirs, under their org's RLS. */
  client: SupabaseClient<Database>;
  sessionId: string;
  /**
   * How often, at most, the console tells the database how many are in the room (#426). See
   * `countRefresh.ts`. Zero reports every change at once, for the tests.
   */
  countRefreshMs?: number;
  /**
   * How often, before jitter, the console reads the room over the Data API while its channel is
   * not up. Injectable for the tests.
   */
  pollMs?: number;
  /**
   * The first wait, before jitter, before a live console that has heard no broadcast reads the
   * room; then twice it, then three times it for good (`safetyStep`).
   */
  safetyMs?: number;
  /** How long after a failed read of the tallies the console reads them once more. */
  tallyRetryMs?: number;
}

/**
 * How often a console whose channel is not up reads the room itself, before jitter (×0.875–1.125).
 * One indexed read of the host's own session row on the Data API, which is a different connection
 * from the socket, and only while the socket is down: a projector on a network that drops
 * WebSockets still follows the room.
 */
export const HOST_POLL_MS = 4_000;

/**
 * How long a console whose channel is live, but which has heard no state broadcast since it last
 * joined, first waits before reading the room anyway, before jitter (×0.875–1.125). The same
 * safety net a phone has, on the same back-off (`SAFETY_READ_STEPS_MS`: 20 s, 40 s, then every
 * 60 s, from 20 s again on each rejoin; compute pass 2026-12): the first broadcast heard ends it.
 */
export const HOST_SAFETY_MS = 20_000;

/**
 * How long after a read of the tallies failed the console reads them once more (compute pass
 * 2026-12). If that fails too, the next read of the room reads them again.
 */
export const TALLY_RETRY_MS = 2_000;

/**
 * What a state says about the room, as one string to compare: everything a state row carries but
 * the waiting screen's count (#426) and the time it was written.
 */
function roomFacts(state: LiveSessionState): string {
  const { status, position, itemCount, reveal, timer } = state;
  return JSON.stringify([
    status,
    position,
    itemCount,
    reveal,
    timer.seconds,
    timer.endsAt,
    timer.remainingMs,
  ]);
}

function subscribe<T>(listeners: Set<T>, listener: T): Unsubscribe {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function createSupabaseHost(options: HostTransportOptions): LiveHostTransport {
  const { client, sessionId } = options;

  const views = new Set<(view: SessionView<Item>) => void>();
  const presence = new Set<(roster: Participant[]) => void>();
  const aggregates = new Set<(aggregate: ItemAggregate) => void>();
  const connections = new Set<(status: LiveConnection, rejoined: boolean) => void>();

  let state: LiveSessionState = {
    status: "lobby",
    position: null,
    itemCount: 0,
    reveal: false,
    timer: NO_TIMER,
  };
  /** How far the database's clock is ahead of this laptop's (#182). Measured on `open()`. */
  let offset = 0;
  let itemIds: string[] = [];
  let code = "";
  let mode: SessionMode = "instructor_paced";
  let current: Item | null = null;
  let closed = false;
  /** Whether the channel has been up before, so a rejoin can be told from the first subscribe. */
  let subscribed = false;
  /** Whether the channel is up now. */
  let live = false;
  /**
   * Whether the channel has failed since it was last up — or, for a channel that has never been up,
   * at all. A `SUBSCRIBED` after that has missed whatever changed meanwhile, however `open()` went.
   */
  let failed = false;
  /** The next read of the room while the channel is not up (see `schedulePoll`). */
  let pollTimer: ReturnType<typeof setTimeout> | null = null;
  const pollMs = options.pollMs ?? HOST_POLL_MS;
  /** The next safety read while the channel is live and no broadcast has come (`scheduleSafety`). */
  let safetyTimer: ReturnType<typeof setTimeout> | null = null;
  const safetyMs = options.safetyMs ?? HOST_SAFETY_MS;
  /** Whether a state broadcast has been heard since the channel last joined. */
  let heardBroadcast = false;
  /** Safety reads sent since the channel last joined: the back-off's step (`safetyStep`). */
  let safetyRound = 0;
  /**
   * The tallies are owed (compute pass 2026-12): a read of them failed, so whatever the trigger
   * wrote since the last read that got through has not been told to `onAggregate` yet. With the
   * items the failed read would have named them by, and the one retry it gets.
   */
  let talliesOwed = false;
  let owedItems: (Item | null)[] = [];
  let tallyRetry: ReturnType<typeof setTimeout> | null = null;
  const tallyRetryMs = options.tallyRetryMs ?? TALLY_RETRY_MS;
  /** The last read of the answers, for the other ask on the same tick to reuse (#197). */
  let lastRead: SharedRead | null = null;
  /** The newest state broadcast taken, so one that arrives late is dropped (compute pass 2026-12). */
  const order = createStateOrder();
  /**
   * Each tally row of this session as last read, by position, so only a row the trigger has written
   * since is told to `onAggregate` (compute pass 2026-12). Null until `open()` has read them: rows
   * that were there before the console opened are its snapshot's business, not news.
   */
  let tallies: Map<number, string> | null = null;
  /**
   * The room as this console last told its listeners about it, so a row that describes exactly
   * that room — a count refresh (#426) — is not a reason to read it again. Not what it last *read*:
   * a move reads the room straight after it (`settleFrom`), usually before the channel's echo of
   * the move arrives, and that echo is still what loads the item the room moved to.
   */
  let readFacts: string | null = null;
  /**
   * The waiting screen's count (#426): phones no longer hear Presence, so this console — which
   * does — reports how many are in its roster when that number changes, a leave included. The
   * database caps it at how many have joined. A report that fails is made again a few times, an
   * interval apart (`countRefresh.ts`).
   */
  const counting = createCountRefresh(async (present) => {
    if (closed) return true;
    // supabase-js answers a failed call with `{ error }` rather than throwing; both are a "no",
    // which `createCountRefresh` reports again a few times. A throw is its to catch.
    const { error } = await client.rpc("refresh_participant_count", {
      target: sessionId,
      present,
    });
    return error === null;
  }, options.countRefreshMs);

  /**
   * Registered as soon as the console exists rather than at `open()`: a component subscribes on
   * mount and awaits the snapshot after, and a subscription that quietly did nothing until the
   * promise settled would drop whatever happened in between.
   */
  // A host watches the roster and is never in it, so it subscribes and never tracks.
  //
  // Private (#149), like every participant's: one topic is one kind of channel. The host needs no
  // minted token for it — their own Supabase session is already a JWT, and the `realtime.messages`
  // policy lets a signed-in author into a session their org can read.
  const channel = client.channel(liveTopic(sessionId), { config: { private: true } });

  /**
   * The room's state, as the database broadcasts it on every write of the mirror row (compute pass
   * 2026-12). Not `postgres_changes`, which kept Realtime polling the database's change log while
   * a console was open, and not the aggregates either: the topic is one phones read too, so the
   * tallies come with this console's own read of the room (`onStateChanged`).
   */
  channel.on("broadcast", { event: LIVE_STATE_EVENT }, (message: { payload?: unknown }) => {
    // The pipeline works on this connection: the safety read is not needed until a rejoin.
    heardBroadcast = true;
    stopSafety();
    if (!order.take(message.payload)) return;
    const row = publicStateFrom(message.payload);
    if (row !== null && readFacts !== null && roomFacts(row) === readFacts) return;
    // Forgotten until this read lands, so a row that arrives meanwhile — the room moving back
    // to where it was, say — is read for rather than taken as already seen.
    readFacts = null;
    void onStateChanged();
  });
  channel.on("presence", { event: "sync" }, () => {
    const roster = rosterNow();
    counting.saw(roster);
    for (const listener of [...presence]) listener(roster);
  });

  /**
   * Settles when the channel has come up — **or when it has failed to**, which is the point.
   *
   * `open()` awaits this, and a console that hangs because a socket never opened is a console that
   * shows a host nothing and lets them move nothing, on a projector, in front of a class. A
   * refused or timed-out channel resolves it too: the snapshot is then read from the Data API,
   * which is a separate connection, and the roster starts empty and fills on the first sync
   * whenever the socket does come up. Rejecting would be worse — it would turn a lost socket into
   * a console that cannot open at all.
   */
  const ready = new Promise<void>((resolve) => {
    // The host's own session token first, or the private channel is joined with the publishable
    // key's and refused. See `presentRealtimeToken`.
    void presentRealtimeToken(client).then(() => {
      // Closed while the token was being fetched: the channel has already been removed, and
      // subscribing it now would open a socket nobody will ever close.
      if (closed) {
        resolve();
        return;
      }
      channel.subscribe((status) => {
        if (status === "SUBSCRIBED") {
          const missed = subscribed || failed;
          live = true;
          failed = false;
          heardBroadcast = false;
          safetyRound = 0;
          stopPolling();
          scheduleSafety();
          // Told before the rejoin's re-read below starts, which it does not wait for.
          notifyConnection("connected", subscribed);
          resolve();
          // A rejoin has missed every change made while the socket was down, and Realtime replays
          // nothing. Re-reading is one indexed query and is what keeps a reconnected console from
          // showing a room that has moved on. So has a first subscribe that came after a failed
          // one: `open()` read the room then, not now. Skipped on a first subscribe that is the
          // first try, where `open()` is about to read anyway.
          if (missed) void onStateChanged();
          subscribed = true;
          return;
        }
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          live = false;
          stopSafety();
          // A channel that was up is coming back (Realtime retries by itself); one that never was
          // is offline until it does. Nothing is said about the close that `close()` asked for.
          if (!closed) {
            failed = true;
            notifyConnection(subscribed ? "reconnecting" : "offline", false);
            schedulePoll();
          }
          resolve();
        }
      });
    });
  });

  /**
   * Reads the room every `pollMs` or so while the channel is not up, so a console whose socket is
   * blocked or down still follows moves made from another window. A read that finds the room as
   * the console last showed it tells nobody.
   */
  function schedulePoll(): void {
    if (closed || live || pollTimer !== null) return;
    pollTimer = setTimeout(
      () => {
        pollTimer = null;
        if (closed || live) return;
        void onStateChanged(true)
          .catch(() => {})
          .finally(schedulePoll);
      },
      pollMs * (0.875 + 0.25 * Math.random()),
    );
  }

  function stopPolling(): void {
    if (pollTimer === null) return;
    clearTimeout(pollTimer);
    pollTimer = null;
  }

  /**
   * Reads the room on the safety back-off while the channel is live and has carried no state
   * broadcast since it joined (compute pass 2026-12). The broadcast is the only thing that tells a
   * live console another window moved the room, so a console that never hears one would otherwise
   * sit on the room it last read. Never once the session has ended or the console has closed.
   */
  function safetyWanted(): boolean {
    return !closed && live && !heardBroadcast && state.status !== "ended";
  }

  function scheduleSafety(): void {
    if (safetyTimer !== null || !safetyWanted()) return;
    safetyTimer = setTimeout(
      () => {
        safetyTimer = null;
        if (!safetyWanted()) return;
        safetyRound += 1;
        void onStateChanged(true)
          .catch(() => {})
          .finally(scheduleSafety);
      },
      safetyStep(safetyRound, safetyMs) * (0.875 + 0.25 * Math.random()),
    );
  }

  function stopSafety(): void {
    if (safetyTimer === null) return;
    clearTimeout(safetyTimer);
    safetyTimer = null;
  }

  /** What the console hears about its channel (PLAN D5). Copied first, as for every other set. */
  function notifyConnection(status: LiveConnection, rejoined: boolean): void {
    for (const listener of [...connections]) listener(status, rejoined);
  }

  /** A host watches the roster and is never in it, so nothing of its own is folded in. */
  function rosterNow(): Participant[] {
    return rosterFrom(channel.presenceState<PresenceEntry>());
  }

  /**
   * How many people this tally is over. Presence knows who is in the room; the tally knows how
   * many answered. Neither alone is right — a phone that locks after its owner answered would
   * make the roster smaller than the count of answers — so it is the larger of the two.
   *
   * The in-memory adapter computes the same number the same way (`memoryRoom.ts`). It used to
   * take the union of the two sets, which differs from `max` as soon as one answerer leaves while
   * non-answerers stay; over a channel there is no such union to take, because a tally deliberately
   * carries no participant ids. Both now say `max`, the conformance suite pins it, and the
   * interface has one meaning rather than two.
   */
  function toAggregate(row: AggregateRow, known: readonly (Item | null)[]): ItemAggregate {
    const responded = Number(row.responded);
    // An item nobody has answered has no marks to take a maximum from, so the host supplies it
    // from the item it holds whenever the tally is about one: the item the room is on, or the one
    // it has just left (the tally an advance writes is read after the room has moved).
    const held = known.find((item) => item !== null && item.id === row.item_ref) ?? null;
    return {
      itemId: row.item_ref,
      position: row.item_position,
      present: Math.max(rosterNow().length, responded),
      responded,
      fullMarks: Number(row.full_marks),
      partialMarks: Number(row.partial_marks),
      noMarks: Number(row.no_marks),
      meanPoints: Number(row.mean_points),
      maxPoints: held !== null ? maxPoints(held) : Number(row.max_points),
    };
  }

  async function loadItem(): Promise<Item | null> {
    const id = itemAt(itemIds, state);
    if (id === null) return null;
    const { data, error } = await client
      .from("items")
      .select(ITEM_COLUMNS)
      .eq("id", id)
      .maybeSingle();
    if (error || !data) return null;
    const stored = fromItemRow(data);
    return stored.ok ? stored.value : null;
  }

  async function readSession(): Promise<void> {
    const { data, error } = await client
      .from("sessions")
      .select(
        "code, mode, status, current_position, reveal, item_set, timer_seconds, item_ends_at, timer_remaining_ms",
      )
      .eq("id", sessionId)
      .maybeSingle();
    if (error) throw new Error("The session could not be read.");
    // A session the host cannot see reads as gone, exactly like the authoring functions.
    if (!data) throw new LiveSessionError("not_open");
    const before = roomFacts(state);
    code = data.code;
    mode = data.mode;
    itemIds = Array.isArray(data.item_set) ? (data.item_set as string[]) : [];
    state = pacedState(
      {
        status: data.status,
        position: data.current_position,
        itemCount: itemIds.length,
        reveal: data.reveal,
        // Typed columns from the host's own read; `readTimer` only fails on a row this app did
        // not write, which reads as no clock rather than as a console that cannot open.
        timer:
          readTimer(data.timer_seconds, data.item_ends_at, data.timer_remaining_ms) ?? NO_TIMER,
      },
      // #185: a student-paced room says so, and the reducer refuses its per-item moves.
      data.mode,
    );
    // The room has moved, paused or shown its answer since the shared read began: an ask after
    // this reads afresh rather than reusing rows from before the change (#726).
    if (roomFacts(state) !== before) lastRead = null;
  }

  /**
   * Measures the database's clock against this laptop's, so the console counts down on the same
   * clock the phones do and the server refuses by (#182). One round trip on `open()`; a failure
   * leaves the offset where it was, which on a first open is this laptop's own clock.
   */
  async function measureClock(): Promise<void> {
    const sentAt = Date.now();
    const { data, error } = await client.rpc("server_clock");
    const receivedAt = Date.now();
    if (error || typeof data !== "string") return;
    const serverNow = Date.parse(data);
    if (!Number.isNaN(serverNow)) offset = clockOffset(serverNow, sentAt, receivedAt);
  }

  const serverNow = (): number => Date.now() + offset;

  /**
   * Reads the room back after a move, so the console holds the clock the trigger derived rather
   * than the one the reducer guessed with this laptop's time. If the read fails the reducer's
   * answer stands; the channel's echo corrects it either way.
   */
  async function settleFrom(guess: LiveSessionState): Promise<LiveSessionState> {
    try {
      await readSession();
    } catch {
      state = guess;
      lastRead = null;
    }
    return state;
  }

  /** What a timer function's refusal means: the room ended under it, or its clock was gone. */
  async function timerRefusal(): Promise<LiveSessionError> {
    try {
      await readSession();
    } catch {
      return new LiveSessionError("not_open");
    }
    return new LiveSessionError(state.status === "ended" ? "not_open" : "no_timer");
  }

  /**
   * This session's tally rows, under the host's own row level security, or null when the read
   * failed. One indexed read: a session has at most one row per item.
   */
  async function readTallies(): Promise<AggregateRow[] | null> {
    try {
      const { data, error } = await client
        .from("session_item_aggregates")
        .select(AGGREGATE_COLUMNS)
        .eq("session_id", sessionId);
      if (error) return null;
      return (data ?? []) as unknown as AggregateRow[];
    } catch {
      return null;
    }
  }

  /** What makes a tally row news: anything in it, its count time included. */
  const tallyMark = (row: AggregateRow): string => JSON.stringify(row);

  /**
   * Takes a read of the tally rows and hands back the ones written since the last read: the
   * trigger rewrites a row on every advance, reveal and end that concerns it (ADR 0002), with a new
   * `computed_at`, so a row that changed is one it has written. The first read only takes note.
   */
  function newTallies(rows: AggregateRow[] | null): AggregateRow[] {
    if (rows === null) return [];
    const before = tallies;
    tallies = new Map(rows.map((row) => [Number(row.item_position), tallyMark(row)]));
    if (before === null) return [];
    return rows
      .filter((row) => before.get(Number(row.item_position)) !== tallyMark(row))
      .sort((a, b) => a.item_position - b.item_position);
  }

  /**
   * Takes a read of the tally rows on behalf of a state-change read (or its retry) and tells
   * `onAggregate` about each row written since the last read that got through. A read that failed
   * leaves the tallies owed: read once more `tallyRetryMs` later (`retry`), and in any case on the
   * next read of the room, so a tally the trigger wrote is never lost to one failed request.
   */
  function takeTallies(rows: AggregateRow[] | null, known: (Item | null)[], retry: boolean): void {
    if (rows === null) {
      // The items to name a tally by: those this read knew, and those an earlier failure did.
      owedItems = talliesOwed ? [...known, ...owedItems] : known;
      talliesOwed = true;
      if (retry && tallyRetry === null && !closed) {
        tallyRetry = setTimeout(() => {
          tallyRetry = null;
          void catchUpTallies();
        }, tallyRetryMs);
      }
      return;
    }
    const names = talliesOwed ? [...known, ...owedItems] : known;
    talliesOwed = false;
    owedItems = [];
    for (const row of newTallies(rows)) {
      const aggregate = toAggregate(row, names);
      // Copied before dispatch: a listener may close the console, which clears these sets, and
      // mutating a Set mid-iteration silently drops whoever had not been reached yet.
      for (const listener of [...aggregates]) listener(aggregate);
    }
  }

  /** The one retry of a failed tally read. A failure here waits for the next read of the room. */
  async function catchUpTallies(): Promise<void> {
    if (closed || !talliesOwed) return;
    const rows = await readTallies();
    if (closed) return;
    takeTallies(rows, [current], false);
  }

  /**
   * Reads the room and tells the console. `quiet`: only if it differs from what was last shown.
   *
   * The tally rows are read beside the item (compute pass 2026-12). The trigger writes them only in
   * the update that moves the room, and that update is what this read follows, so a tally the
   * trigger wrote is in this read: dispatched to `onAggregate` before the room itself, as the
   * channel used to deliver it, ahead of the state read.
   */
  async function onStateChanged(quiet = false): Promise<void> {
    if (closed) return;
    const left = current;
    try {
      await readSession();
    } catch {
      // The session was deleted out from under the console. There is nothing to report a move to.
      return;
    }
    if (quiet && readFacts !== null && roomFacts(state) === readFacts) {
      // The room has not moved, but tallies a failed read left owed are read with it.
      if (talliesOwed) await catchUpTallies();
      return;
    }
    const [item, rows] = await Promise.all([loadItem(), readTallies()]);
    current = item;
    if (closed) return;
    readFacts = roomFacts(state);
    takeTallies(rows, [current, left], true);
    const view: SessionView<Item> = { state, item: current };
    for (const listener of [...views]) listener(view);
  }

  /**
   * The answers to the item the room is on: one read that serves both asks on a tick (#197).
   *
   * The console asks for the tally and for the results panel on the same cadence, and both are
   * counted from the same rows. Whichever asks first reads; the other reuses that read if it asks
   * about the same item within `SHARE_WINDOW_MS`, whether the read is still in flight or has just
   * landed. A read serves each ask at most once, so asking the same thing twice always reads again
   * and a count never stands still because the *other* ask read a moment ago. Null when it failed.
   */
  function responsesFor(ask: Ask, position: number, item: Item): Promise<ResponseRow[] | null> {
    const key = `${position}:${item.id}`;
    const now = Date.now();
    const shared = lastRead;
    if (
      shared !== null &&
      shared.key === key &&
      !shared.served.has(ask) &&
      now - shared.startedAt < SHARE_WINDOW_MS
    ) {
      lastRead = { ...shared, served: new Set([...shared.served, ask]) };
      return shared.rows;
    }
    const rows = readResponses(position);
    lastRead = { key, startedAt: now, rows, served: new Set([ask]) };
    return rows;
  }

  /**
   * Null when the read failed, whether it answered with an error or never answered at all. It is
   * shared by two asks, so a rejection here would otherwise fail the tally and the panel together.
   */
  async function readResponses(position: number): Promise<ResponseRow[] | null> {
    try {
      const { data, error } = await client
        .from("session_responses")
        .select(RESPONSE_COLUMNS)
        .eq("session_id", sessionId)
        .eq("item_position", position);
      if (error) return null;
      return (data ?? []) as unknown as ResponseRow[];
    } catch {
      return null;
    }
  }

  /**
   * The tally for the item the room is on, counted now.
   *
   * It is counted from `session_responses` rather than read from `session_item_aggregates`,
   * because that table is written once per item change (ADR 0002) and so holds nothing at all for
   * the item currently being answered: a console opened when forty of sixty had answered would
   * otherwise say nought. The in-memory adapter counts live for exactly the same reason, and the
   * conformance suite now pins it.
   *
   * This costs one indexed read — the host's, under their org's row level security, and shared
   * with the results panel on the same tick (#197) — and is not a push. What goes out over the
   * channel is still the trigger's row, once per item change.
   */
  async function readAggregate(): Promise<ItemAggregate | null> {
    if (state.position === null || current === null) return null;
    const position = state.position;
    const item = current;
    const read = await responsesFor("aggregate", position, item);
    // While answers can land, a failed read counts as nobody yet, as it always has: a tally is not
    // worth an error, and the next tick corrects it. Once they cannot (paused, or the answer
    // showing), the console asks only until a read lands, so a failure is null: it keeps the count
    // it holds and asks again (#726).
    if (read === null && (state.status !== "running" || state.reveal)) return null;
    const marks = read ?? [];
    let fullMarks = 0;
    let partialMarks = 0;
    let noMarks = 0;
    let total = 0;
    for (const mark of marks) {
      const points = Number(mark.points);
      const possible = Number(mark.max_points);
      total += points;
      if (points >= possible) fullMarks += 1;
      else if (points > 0) partialMarks += 1;
      else noMarks += 1;
    }
    const responded = marks.length;
    return {
      itemId: item.id,
      position,
      present: Math.max(rosterNow().length, responded),
      responded,
      fullMarks,
      partialMarks,
      noMarks,
      meanPoints: responded === 0 ? 0 : Math.round((total / responded) * 100) / 100,
      maxPoints: maxPoints(item),
    };
  }

  /**
   * How the room answered the item it is on (#180): the stored answers for this position, read
   * under the host's own row level security (their org's authors only; a participant and anon
   * read none, which `live_aggregates.test.sql` pins), and counted here by `distributionFor`.
   *
   * Counted in the host's own process because the host already holds the item with its key; the
   * responses go nowhere but this console. The same read as the tally's on the same tick (#197),
   * and nothing on the channel.
   */
  async function readResults(): Promise<Distribution | null> {
    if (state.position === null || current === null) return null;
    const item = current;
    const rows = await responsesFor("results", state.position, item);
    if (rows === null) return null;
    return distributionFor(
      item,
      rows.map((row) => row.response),
    );
  }

  /**
   * The item the room is on, fetched when this console does not yet hold one — or holds another.
   * `current` is otherwise only set by `open()` and by a channel message, so a console that opened
   * on a lobby and then started the room itself has moved the room without yet being told about
   * it, and one that has just moved the room (`advance`, `goto` in #183) still holds the item it
   * left until the echo lands: a tally for item 1 must not be stamped with item 3's id and maximum
   * in the meantime. False when the room could not be read or the console has closed meanwhile.
   */
  async function ensureCurrent(): Promise<boolean> {
    if (state.position !== null && (current === null || current.id !== itemAt(itemIds, state))) {
      try {
        await readSession();
      } catch {
        return false;
      }
      current = await loadItem();
    }
    return !closed;
  }

  /**
   * Runs one host command. The reducer decides whether it is allowed and what the room becomes;
   * the database is then told, and the trigger is free to disagree — if it does, the update fails
   * and this rejects rather than pretending the move happened.
   */
  async function run(
    command: HostCommand | TimerCommand | "goto",
    position = 0,
  ): Promise<LiveSessionState> {
    if (closed) throw new Error("This console has been closed.");
    const result =
      command === "goto"
        ? goToItem(state, position, serverNow())
        : applyHostCommand(state, command, serverNow());
    if (!result.ok) throw new LiveSessionError(result.refusal);

    if (command === "extend_timer" || command === "stop_timer") {
      // The two timer buttons are functions, not updates: "fifteen more seconds" has to be read
      // off the row and written back in one place, under a lock, by the database's clock (#182).
      const { error } = await client.rpc(
        command === "extend_timer" ? "extend_item_timer" : "stop_item_timer",
        { target: sessionId },
      );
      if (error) throw await timerRefusal();
    } else if (command === "end") {
      // Idempotent in the database (#128), so a double-tapped button is not an error. Through the
      // same wrapper the rest of the app ends a session with, rather than a second call site for
      // the same function: #132 made this the only way a room is ended.
      const ended = await endSession(client, sessionId);
      if (!ended.ok) throw new LiveSessionError("not_open");
    } else {
      const { error } = await client
        .from("sessions")
        .update({
          // The clock is not sent: the guard trigger derives it from the move (#182).
          status: result.state.status,
          current_position: result.state.position,
          reveal: result.state.reveal,
        })
        .eq("id", sessionId);
      if (error) throw new LiveSessionError("not_open");
    }

    // Held locally so the next command is guarded against what the room now is rather than what it
    // was; listeners still hear about it only when the change comes back over the channel, so no
    // one is told twice.
    return settleFrom(result.state);
  }

  /** Chooses the per-item time (#182). A column the host owns, so a plain update. */
  async function setTimer(seconds: number | null): Promise<LiveSessionState> {
    if (closed) throw new Error("This console has been closed.");
    const result = chooseTimer(state, seconds);
    if (!result.ok) throw new LiveSessionError(result.refusal);
    const { error } = await client
      .from("sessions")
      .update({ timer_seconds: seconds })
      .eq("id", sessionId);
    if (error) throw new LiveSessionError("not_open");
    return settleFrom(result.state);
  }

  return {
    async open(): Promise<HostSnapshot> {
      await ready;
      await measureClock();
      await readSession();
      const [item, rows] = await Promise.all([loadItem(), readTallies()]);
      current = item;
      // Rows already written are the snapshot's to show, not news (`newTallies`). A failed read
      // leaves nothing noted; the next one then only takes note in turn.
      if (tallies === null) newTallies(rows);
      readFacts = roomFacts(state);
      return {
        sessionId,
        code,
        mode,
        roster: rosterNow(),
        aggregate: await readAggregate(),
        state,
        item: current,
      };
    },

    async close(): Promise<void> {
      if (closed) return;
      closed = true;
      stopPolling();
      stopSafety();
      if (tallyRetry !== null) clearTimeout(tallyRetry);
      tallyRetry = null;
      counting.stop();
      views.clear();
      presence.clear();
      aggregates.clear();
      connections.clear();
      await client.removeChannel(channel);
    },

    onSessionState: (listener) => subscribe(views, listener),
    onPresence: (listener) => subscribe(presence, listener),
    onAggregate: (listener) => subscribe(aggregates, listener),
    onConnection: (listener) => subscribe(connections, listener),

    /**
     * The same live count `open()` reports, asked for on its own. One indexed read on the host's
     * own connection, under their org's row level security, and no Realtime message at all —
     * which is what lets a console show answers arriving without breaking ADR 0002's budget.
     *
     * It fetches the item first when it does not have one. A tally names the item it is about and
     * takes its maximum from it, and `current` is otherwise only ever set by `open()` and by a
     * channel message — so a console that opened on a lobby and then started the room itself has
     * moved the room without yet being told about it. Waiting for the echo would mean the count a
     * host watches depends on the state broadcast reaching their own screen; this way it depends on
     * nothing but the read it was going to make anyway.
     */
    async aggregate(): Promise<ItemAggregate | null> {
      if (closed || !(await ensureCurrent())) return null;
      return readAggregate();
    },

    /**
     * Asked for alongside `aggregate()`, and fetches the item first on the same terms. Asked on
     * the same tick, the two share one read of the answers (#197).
     */
    async results(): Promise<Distribution | null> {
      if (closed || !(await ensureCurrent())) return null;
      return readResults();
    },

    /**
     * The student-paced board (#185). Two reads under the host's own row level security — who
     * joined, and which positions each has answered — and no Realtime message. See `progress.ts`.
     *
     * Asked about one position (the not-answered list, compute pass 2026-12), only that item's
     * answers are read; and when it is the item the room is on, they are the same rows the tally
     * and the results panel read on the same tick, so that read serves all three. Who has joined is
     * still read every time: a phone on the HTTP fallback never shows up in presence.
     */
    async progress(position?: number): Promise<SessionProgress | null> {
      if (closed || state.status === "lobby") return null;
      if (position === undefined) return readProgress(client, sessionId, state.itemCount);
      const answers =
        current !== null && state.position === position
          ? responsesFor("progress", position, current).then((rows) =>
              rows === null
                ? null
                : rows.map((row) => ({
                    participant_id: row.participant_id,
                    item_position: position,
                  })),
            )
          : undefined;
      return readProgress(client, sessionId, state.itemCount, { position, answers });
    },

    start: () => run("start"),
    advance: () => run("advance"),
    reveal: () => run("reveal"),
    pause: () => run("pause"),
    resume: () => run("resume"),
    end: () => run("end"),
    // #183. An ordinary update like `advance`, to a position the host chose; the guard trigger
    // holds the same rules as `goToItem` and clears the reveal and re-arms the clock itself.
    goto: (position) => run("goto", position),
    setTimer,
    extendTimer: () => run("extend_timer"),
    stopTimer: () => run("stop_timer"),
    serverNow,
  };
}
