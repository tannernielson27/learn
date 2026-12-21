/**
 * The participant half of the Supabase adapter: a `LiveSessionTransport` over Realtime and two
 * route handlers (#131, ADR 0002), and — since #133 — the one connection a student's phone has.
 *
 * A student is not signed in, so this connection has no Postgres identity at all. What it can do
 * is therefore small on purpose:
 *
 *   * **State** arrives as a broadcast the database sends on the session's private channel each
 *     time `live.session_public_state` is written (compute pass 2026-12,
 *     `20261215030000_live_state_broadcast.sql`): the mirror of the session that holds no org, no
 *     host, no code and no item ids. The session row itself stays unreadable to `anon`, as #128
 *     left it. The whole row is in the message, so a pause or a resume costs no request of its own.
 *   * **Presence** is one way: this phone tracks itself, so the host's roster has its name, and it
 *     is sent nobody else's (#426). How many are in the session arrives as a number,
 *     `participant_count` on the same mirror row, and on every read of the view.
 *   * **The item, this phone's own answer, and the key at reveal** come from
 *     `POST /api/live/view`, because only a server may read `public.items`. What comes back is a
 *     `ParticipantItem` — branded so that an item still carrying an `answerKey` would not
 *     type-check (#130) — and a `revealed` block that is null until the host has revealed
 *     (ADR 0003).
 *   * **Answers** go to `POST /api/live/submit`, which scores them server-side and answers with
 *     an acknowledgement carrying no marks.
 *
 * ## Two entries, because a phone arrives two ways (#133)
 *
 * `join(code, identity)` is the first one: a typed or scanned code becomes a participant. But the
 * page a student actually lives on is reached by reload, by reconnect and by
 * `router.refresh()`, and none of those has a code — `resume_participant` deliberately does not
 * return one. `resume(identity)` is that entry: the page has already turned the httpOnly cookie
 * into a participant on the server, and hands down who they are.
 *
 * This is also why #132's `participantRoom.ts` is gone. It existed because the token seam was
 * open and the lobby needed presence and state without being able to answer anything. Closing the
 * seam removed the reason, and keeping it would have meant a phone showing an item held two
 * channels on the same topic: one to hear the room move, one to answer it.
 *
 * Nothing on this connection is a credential. The cookie is httpOnly and the browser attaches it
 * to these same-origin requests by itself; script on the page cannot read it, and nothing here
 * holds it.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
// Module by module rather than through `@/lib/live`: that barrel value-exports the in-memory
// adapter, which holds items with their keys and imports the scoring engine. This file is what a
// student's phone loads (ADR 0003, `noClientScoring.test.ts`), so it takes only what it uses.
import { LIVE_REFUSALS, LiveSessionError, type LiveRefusal } from "@/lib/live/errors";
import { isSessionCode, normalizeSessionCode } from "@/lib/live/sessionCode";
import {
  SESSION_STATUSES,
  isStudentPaced,
  pacedSet,
  type LiveSessionState,
  type SessionStatus,
} from "@/lib/live/state";
import { clockOffset, readTimer } from "@/lib/live/timer";
import type {
  ItemReveal,
  LiveSessionTransport,
  ParticipantIdentity,
  ParticipantItem,
  ParticipantSnapshot,
  SessionView,
  Unsubscribe,
} from "@/lib/live/transport";
import type { EhrRecordView } from "@/lib/ngn/chartReveal";
import type { ChannelTokenSource } from "./channelTokenSource";
import type { PresenceEntry } from "./presence";
import type { Database } from "@/lib/supabase/database.types";
import {
  LIVE_ROUTES,
  LIVE_STATE_EVENT,
  liveTopic,
  presentRealtimeToken,
  requestTimeout,
  type AnsweredPayload,
  type JoinSession,
  type PacedItemPayload,
  type ParticipantCredentials,
  type ParticipantViewPayload,
  type RefusalPayload,
  type SubmitAckPayload,
} from "./wire";

const DISPLAY_NAME_MAX = 60;

/**
 * What the phone can say about its own connection.
 *
 * "reconnecting" is not an error state: Realtime retries by itself, and this is what lets the
 * screen say so rather than silently showing a room that has moved on.
 */
export type RoomConnection = "connecting" | "live" | "reconnecting" | "refused";

/** Who this phone is, as the page's server render established it. Never asserted by the browser. */
export interface ResumedIdentity {
  sessionId: string;
  participantId: string;
  /** The name the database holds, never the one in the cookie. */
  displayName: string;
  /** Epoch milliseconds from the server's clock, so the roster has an order. */
  joinedAt: number;
}

/**
 * Everything a student's screen is on: the room's state and item, plus the two things only this
 * student may know — what they themselves answered, and, once the host has revealed, the key and
 * their own marks.
 *
 * It is not on `LiveSessionTransport`, and deliberately so. That interface is what *any* adapter
 * owes any participant screen, and `SessionView` there is the pair every one of them has. These
 * two extras are this screen's, delivered through `onStudentView` beside the plain
 * `onSessionState` the conformance suite drives.
 */
export interface StudentView extends SessionView<ParticipantItem> {
  answered: AnsweredPayload | null;
  revealed: ItemReveal | null;
  /**
   * A student-paced room's whole set (#185), item by item with this phone's own answer and — once
   * the host has shown answers — the key and its own marks. Absent unless the room is
   * student-paced and running or paused.
   */
  paced?: PacedItemPayload[];
  /**
   * A case-study room's patient record at the step the room is on (#335), as the server cut it.
   * Absent for a room run from a bank. Null in a whole-quiz room that plays case studies in place
   * (#469) while it is on anything but one of their steps: there is no chart to show.
   */
  record?: EhrRecordView | null;
}

/**
 * The participant connection this adapter returns: a `LiveSessionTransport`, plus the three
 * things only a real socket to a real room can offer.
 */
export interface SupabaseParticipant extends LiveSessionTransport {
  /** Opens the room for a phone that is already in it. See "Two entries" above. */
  resume(identity: ResumedIdentity): Promise<StudentView>;
  /** The view a student's screen renders, including their own answer and the reveal. */
  onStudentView(listener: (view: StudentView) => void): Unsubscribe;
  /**
   * Whether the socket is up. `rejoined` is true when the channel has come up *again*, which is
   * the caller's cue to re-read whatever it is holding: Realtime replays nothing, so every move
   * made while the socket was down was simply not delivered.
   */
  onConnection(listener: (status: RoomConnection, rejoined: boolean) => void): Unsubscribe;
  /**
   * Reads the room now, over HTTP. For a page that has just become visible again or come back
   * online: the socket reconnects by itself, but whatever moved while the phone slept should be
   * on the screen before it does. Never throws; a read that fails is asked for again. Asks for
   * nothing while a read is in flight, or within `WAKE_GAP_MS` of one that got through.
   */
  wake(): void;
}

export interface ParticipantTransportOptions {
  /**
   * The browser client, holding the publishable key and — since #149 — an `accessToken` callback
   * that answers with this participant's channel token. Used for its channel and nothing else.
   */
  client: SupabaseClient<Database>;
  /**
   * The source behind `client`'s `accessToken` (#149), so the transport hears when the server
   * refuses this phone another channel token for good. When it does, the channel is closed and
   * `onConnection` reports `"refused"`, which is final: no `rejoined` will ever follow it, so a
   * screen must not wait for one. Optional because a client with no token source never refuses.
   */
  tokens?: Pick<ChannelTokenSource, "onRefused">;
  /** #129's join path. Only `join` needs it; a resumed phone has already been through it. */
  join?: JoinSession;
  /** Injectable so the conformance suite can drive the real route handlers without a server. */
  fetch?: typeof globalThis.fetch;
  /** Prefixed onto the route paths. Empty in a browser, where they are same-origin. */
  baseUrl?: string;
  /** Waits between tries of a view that did not get through. Injectable for the tests. */
  pause?: (ms: number) => Promise<void>;
  /** The jitter on those waits, in [0, 1). Injectable for the tests. */
  random?: () => number;
}

const STATUSES = new Set<string>(SESSION_STATUSES);

/**
 * How long to wait before each further try of a view that did not get through (#407), before
 * jitter: each is scaled by a factor between 0.5 and 1.5, so the tries fall at 0.2–0.6 s,
 * 0.4–1.2 s and 0.8–2.4 s after the failure before them. Four tries in all, and at most 4.2 s of
 * waiting, which is inside the time a class waits for a slow phone anyway.
 */
export const VIEW_RETRY_WAITS_MS: readonly number[] = [400, 800, 1600];

/**
 * How often a phone whose socket is not live reads the room over HTTP instead, before jitter: each
 * wait is scaled by a factor between 0.875 and 1.125, so the reads fall 3.5–4.5 s apart and a class
 * on one network does not ask in step. A read is one request with no retries of its own, so a
 * phone polling for an hour asks about 75 times in any five minutes, far under the 600 that
 * `take_session_view` allows one participant.
 */
export const VIEW_POLL_MS = 4_000;

/**
 * How long a phone whose socket is live, but which has heard no state broadcast since it last
 * joined, waits before each read of the room anyway, before jitter (×0.875–1.125). A safety net
 * (compute pass 2026-12): a database without the broadcast trigger, a send that fails or a
 * delivery outage must not leave a screen on a room that has moved on. The first broadcast heard
 * ends it, so it costs nothing once the pipeline is proven.
 *
 * It backs off: 20 s, then 40 s, then 60 s and every 60 s after, starting again at 20 s on each
 * rejoin. A quiet room that is healthy but has not moved, so has sent no broadcast, costs a phone
 * about one read a minute (61 in an hour, not 180).
 */
export const SAFETY_READ_STEPS_MS: readonly number[] = [20_000, 40_000, 60_000];

/** The first of those waits. */
export const SAFETY_READ_MS = 20_000;

/**
 * The wait before the safety read numbered `round` (0 first) on this connection, before jitter:
 * `base`, twice it, then three times it for good. The host's console steps the same way.
 */
export function safetyStep(round: number, base: number = SAFETY_READ_MS): number {
  return base * Math.min(round + 1, SAFETY_READ_STEPS_MS.length);
}

/**
 * The waits before asking again for a move whose read did not get through, before jitter (each is
 * scaled by 0.5–1.5): 2 s, then doubling, never more than 16 s, until a read gets through.
 */
export const REFRESH_BACKOFF_MS = 2_000;
export const REFRESH_BACKOFF_CAP_MS = 16_000;

/**
 * How long after a read of the room got through a `wake` asks for nothing. A phone coming back
 * fires `visibilitychange`, `pageshow` and `online` together, and a room read a moment ago is the
 * room now.
 */
export const WAKE_GAP_MS = 1_000;

/** The answers that mean "not now" rather than "no": see `askForView`. */
const RETRYABLE_STATUSES: ReadonlySet<number> = new Set([502, 503, 504]);

/**
 * Reads a `live.session_public_state` row off the wire, or null.
 *
 * Checked rather than trusted, and null rather than thrown: this runs inside a socket listener on
 * a student's phone, where the only useful answer to a payload that is not a state row is to
 * ignore it and ask the server instead.
 */
export function publicStateFrom(row: unknown): LiveSessionState | null {
  if (typeof row !== "object" || row === null) return null;
  const {
    status,
    item_position: position,
    item_count: count,
    reveal,
    timer_seconds: seconds,
    item_ends_at: endsAt,
    timer_remaining_ms: left,
  } = row as Record<string, unknown>;
  if (typeof status !== "string" || !STATUSES.has(status)) return null;
  if (position !== null && typeof position !== "number") return null;
  if (typeof count !== "number" || typeof reveal !== "boolean") return null;
  // The clock (#182). A row without all three columns is not one this app wrote, so it falls
  // through to a fetch like any other payload that is not a state row.
  const timer = readTimer(seconds, endsAt, left);
  if (timer === null) return null;
  return {
    status: status as SessionStatus,
    position: position ?? null,
    itemCount: count,
    reveal,
    timer,
  };
}

/**
 * The waiting screen's count off a mirror row or a view (#426), or null when there is none: a
 * database the migration has not reached, or anything that is not a whole, non-negative number.
 */
export function countFrom(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
}

/**
 * The order number a state broadcast carries (`version`, compute pass 2026-12), or null when it
 * carries none a client can compare: a later write always carries a larger one.
 */
export function stateVersionOf(payload: unknown): number | null {
  if (typeof payload !== "object" || payload === null) return null;
  const { version } = payload as Record<string, unknown>;
  return typeof version === "number" && Number.isFinite(version) ? version : null;
}

/**
 * Remembers the newest state broadcast taken, and says whether another is newer (compute pass
 * 2026-12). The database numbers them in the order the row was written, and a message that arrives
 * after a later one would put an older room back on the screen. One without a number is taken.
 */
export function createStateOrder(): { take(payload: unknown): boolean; reset(): void } {
  let newest: number | null = null;
  return {
    take(payload) {
      const version = stateVersionOf(payload);
      if (version === null) return true;
      if (newest !== null && version <= newest) return false;
      newest = version;
      return true;
    },
    reset() {
      newest = null;
    },
  };
}

/**
 * Whether two reads of the view would put the same thing on a screen. `serverNow` is left out on
 * purpose: it differs on every read and is only ever used for the clock offset.
 */
function sameView(a: ParticipantViewPayload, b: ParticipantViewPayload): boolean {
  const shown = ({ state, item, answered, revealed, set, record }: ParticipantViewPayload) =>
    JSON.stringify([state, item, answered, revealed, set ?? null, record ?? null]);
  return shown(a) === shown(b);
}

/**
 * The view held, under a state message that needed no fetch (a pause, a resume, an end). The mode
 * is not on the mirror row, so it is carried over from what was held; and a student-paced set is
 * dropped the moment the room is no longer on it (#185), exactly as the server would answer.
 */
function restated(held: ParticipantViewPayload, next: LiveSessionState): ParticipantViewPayload {
  const state = isStudentPaced(held.state) ? { ...next, mode: held.state.mode } : next;
  if (held.set === undefined || pacedSet(held.set, state) !== null) return { ...held, state };
  const rest = { ...held, state };
  delete rest.set;
  return rest;
}

/** Adds a listener to a set and hands back the unsubscribe. Calling it twice is harmless. */
function subscribe<T>(listeners: Set<T>, listener: T): Unsubscribe {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function readName(identity: ParticipantIdentity): string {
  const displayName = identity.displayName.trim();
  if (displayName === "") throw new LiveSessionError("no_name");
  if (displayName.length > DISPLAY_NAME_MAX) throw new LiveSessionError("name_too_long");
  return displayName;
}

export function createSupabaseParticipant(
  options: ParticipantTransportOptions,
): SupabaseParticipant {
  const call = options.fetch ?? globalThis.fetch;
  const base = options.baseUrl ?? "";
  const pause =
    options.pause ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const random = options.random ?? Math.random;

  const views = new Set<(view: SessionView<ParticipantItem>) => void>();
  const students = new Set<(view: StudentView) => void>();
  const counts = new Set<(count: number) => void>();
  const reveals = new Set<(revealed: ItemReveal) => void>();
  const connections = new Set<(status: RoomConnection, rejoined: boolean) => void>();

  /** Who this connection is. Set by `join` or by `resume`, and by nothing else. */
  let me: ResumedIdentity | null = null;
  /** Only `join` produces these; only a `ParticipantSnapshot` needs the code and the mode. */
  let credentials: ParticipantCredentials | null = null;
  let channel: ReturnType<SupabaseClient<Database>["channel"]> | null = null;
  /**
   * Which entry this connection is on. `leave` bumps it, so an entry that was still in flight
   * when a component unmounted can tell that it is finishing into a room nobody is in any more.
   * Without it the awaited `options.join(...)` comes back and quietly undoes the `leave`, putting
   * a name back in the roster and leaving a channel open for the rest of the session — and
   * `leave` is documented in `transport.ts` as safe to call from a cleanup without checking,
   * which is exactly what this makes true.
   */
  let generation = 0;
  let gone = false;
  /** So a reveal that stays true across several state messages is announced once. */
  let announcedReveal: number | null = null;
  /** The same, for each item of a student-paced set (#185): every one is announced once. */
  let announcedPaced = new Set<number>();
  /** The last view fetched, so a state message that needs no fetch can be answered from it. */
  let held: ParticipantViewPayload | null = null;
  /**
   * How far the session's clock is ahead of this phone's, from the last view fetched (#182). Zero
   * until the first one lands, which is before any item — and so any countdown — is on the screen.
   * Kept across a `leave`: it is a fact about this phone's clock, not about a room.
   */
  let offset = 0;
  /**
   * Reads of the view, numbered in the order they were sent, and the newest one shown (#193). Two
   * reads can be in flight at once — the entry's, and the one the subscription coming up asks for
   * — and the one sent first may land last. It must not put the older room back on the screen.
   */
  let readsSent = 0;
  let newestShown = 0;
  /**
   * How many are in the room, as far as this phone has heard (#426). Null until the database has
   * said: a view or a row from before the migration carries no count.
   */
  let count: number | null = null;
  /** Whether a state row has brought a count since this phone (re)entered. */
  let countFromRow = false;
  /** What the channel last said: `live` once it has subscribed and tracked, `down` on a failure. */
  let socket: "connecting" | "live" | "down" = "connecting";
  /** Whether, with the socket down, a read over HTTP has got through since (see `readAnswered`). */
  let viaHttp = false;
  /** Reads in a row that did not get through, since the last one that did (see `readFailed`). */
  let failedReads = 0;
  /** The server has finished with this phone (#149): nothing is asked or reported after it. */
  let refused = false;
  /** The next HTTP read while the socket is not live (see `schedulePoll`). */
  let pollTimer: ReturnType<typeof setTimeout> | null = null;
  /** The next safety read while the socket is live and no broadcast has come (see `scheduleSafety`). */
  let safetyTimer: ReturnType<typeof setTimeout> | null = null;
  /** Whether a state broadcast has been heard since the channel last joined (see `scheduleSafety`). */
  let heardBroadcast = false;
  /** Safety reads sent since the channel last joined: the back-off's step (see `safetyStep`). */
  let safetyRound = 0;
  /**
   * How many reads had been sent when a state message was last shown straight from the broadcast
   * (compute pass 2026-12). A read sent no later than that saw the room before the write the
   * message carries, so it must not put that older room back when it lands.
   */
  let appliedAfter = 0;
  /** Whether `keepAsking` is running. */
  let asking = false;
  /**
   * The session has ended and this phone has shown it (compute pass 2026-12). An end is final: no
   * move, no question and no key can follow it, so nothing more is asked and the channel is closed
   * (`finish`).
   */
  let finished = false;
  /** The newest state broadcast taken, so one that arrives late is dropped (compute pass 2026-12). */
  const order = createStateOrder();
  /** Reads of the view not yet answered, and when one last got through (see `wake`). */
  let readsInFlight = 0;
  let lastReadAt = Number.NEGATIVE_INFINITY;

  /**
   * Takes a count from a row or a view. The count goes down when someone leaves, so a smaller
   * number is news, not an old one. Rows arrive in the order they were written, so the latest row
   * is the room; a view's count, read at some moment in between, only stands in until the first
   * row has come. An equal number tells nobody anything.
   */
  function noteCount(next: number | null, source: "row" | "view"): void {
    if (gone || next === null) return;
    if (source === "row") countFromRow = true;
    else if (countFromRow) return;
    if (next === count) return;
    count = next;
    for (const listener of [...counts]) listener(next);
  }

  /**
   * One request for the view, or null when it is worth asking again (#407): the request never
   * got an answer, or the server said it could not reach the database (503) or could not be
   * reached itself (502, 504). Everything else is an answer and is not asked for twice: a 401
   * is the server saying this phone is not in the room, a 429 that it should stop asking, and a
   * 500 that something is broken which asking again will not mend.
   */
  async function askForView(): Promise<Response | null> {
    try {
      const response = await call(`${base}${LIVE_ROUTES.view}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        // The participant cookie is httpOnly, so the browser is what attaches it. Said explicitly
        // rather than left to the default, because it is the whole of this request's authority.
        credentials: "same-origin",
        body: "{}",
        // A request the network swallowed is a request that never got an answer.
        signal: requestTimeout(),
      });
      return RETRYABLE_STATUSES.has(response.status) ? null : response;
    } catch {
      return null;
    }
  }

  /**
   * Reads the view, trying again a few times when the read did not get through (#407).
   *
   * Every phone in the room makes this request in the same instant, because the host's move
   * reaches them all at once. So a moment when the server cannot answer is a moment it cannot
   * answer a whole class, and a read that simply gave up left that phone on the last item until
   * the host's next move. The waits are short, there are three of them, and each is scaled by a
   * random factor: a class that failed together must not come back together.
   *
   * It stops the moment this connection has left the room. When the tries run out it throws, as
   * a read that failed always did, and the next move the host makes asks again.
   *
   * `sending` is called just before each request goes out, the first and every further try, so
   * a caller that orders reads by when they were sent orders them by the try that was answered.
   */
  async function requestView(
    sending: () => void = () => {},
    waits: readonly number[] = VIEW_RETRY_WAITS_MS,
  ): Promise<ParticipantViewPayload> {
    if (me === null) throw new LiveSessionError("not_joined");
    const mine = generation;
    let sentAt = Date.now();
    sending();
    readsInFlight += 1;
    let response: Response | null;
    try {
      response = await askForView();
      for (const wait of waits) {
        if (response !== null) break;
        await pause(wait * (0.5 + random()));
        if (gone || mine !== generation) throw new LiveSessionError("not_joined");
        sentAt = Date.now();
        sending();
        response = await askForView();
      }
    } finally {
      readsInFlight -= 1;
    }
    if (response === null) {
      if (!gone && mine === generation) readFailed();
      throw new Unreachable();
    }
    // The only 401 the view route answers is the database saying this phone is nobody (#407).
    if (response.status === 401 && !gone && mine === generation) refuseForGood();
    if (!response.ok) throw await asError(response);
    let payload: ParticipantViewPayload;
    try {
      payload = (await response.json()) as ParticipantViewPayload;
    } catch {
      // The body did not arrive: the deadline fell while it was downloading, or the network went.
      if (!gone && mine === generation) readFailed();
      throw new Unreachable();
    }
    lastReadAt = Date.now();
    if (!gone && mine === generation) readAnswered();
    if (typeof payload.serverNow === "number" && Number.isFinite(payload.serverNow)) {
      offset = clockOffset(payload.serverNow, sentAt, Date.now());
    }
    return payload;
  }

  function announce(payload: ParticipantViewPayload): void {
    held = payload;
    const view: SessionView<ParticipantItem> = {
      state: payload.state,
      item: payload.item,
      ...(payload.set === undefined ? {} : { set: payload.set.map((entry) => entry.item) }),
    };
    // Copied before dispatch: a listener may call `leave`, which clears these sets, and mutating
    // a Set mid-iteration silently drops whoever had not been reached yet.
    for (const listener of [...views]) listener(view);
    for (const listener of [...students]) listener(studentView(payload));
    announcePacedReveals(payload.set);

    if (payload.state.status === "ended") finish();
    // The first room held on a live channel that has heard no broadcast yet starts the safety read.
    else scheduleSafety();

    if (payload.revealed === null) {
      announcedReveal = null;
      return;
    }
    if (announcedReveal === payload.revealed.position) return;
    announcedReveal = payload.revealed.position;
    for (const listener of [...reveals]) listener(payload.revealed);
  }

  /**
   * After an ended view has been shown: the room is final. The channel is closed and nothing more
   * is read — no poll, no wake, no rejoin — so a class's phones stop costing a socket each, and the
   * token refreshes that kept those sockets alive, for as long as their tabs stayed open.
   * `leave` still works afterwards, and a new entry starts afresh.
   */
  function finish(): void {
    if (finished || gone) return;
    finished = true;
    stopPolling();
    const open = channel;
    channel = null;
    if (open !== null) void Promise.resolve(options.client.removeChannel(open)).catch(() => {});
  }

  /** "Show answers" in a student-paced room (#185): one reveal per item, each announced once. */
  function announcePacedReveals(set: PacedItemPayload[] | undefined): void {
    const revealed = (set ?? []).flatMap((entry) => (entry.revealed === null ? [] : [entry]));
    if (revealed.length === 0) {
      announcedPaced = new Set();
      return;
    }
    for (const entry of revealed) {
      if (announcedPaced.has(entry.position) || entry.revealed === null) continue;
      announcedPaced.add(entry.position);
      for (const listener of [...reveals]) listener(entry.revealed);
    }
  }

  /**
   * Reads the view, and says whether it is still the newest read to come back. A read that lost
   * the race is not announced; the caller answers from `held`, which the newer one has set.
   *
   * Numbered by the request that was answered, not by when the read began (#407): a read that
   * failed and was tried again a second later has seen a later room than a read begun in between,
   * and must not be put behind it.
   */
  async function readView(
    waits?: readonly number[],
  ): Promise<{ payload: ParticipantViewPayload; newest: boolean; stale: boolean }> {
    let sent = 0;
    const payload = await requestView(() => {
      readsSent += 1;
      sent = readsSent;
    }, waits);
    const newest = sent > newestShown;
    if (newest) newestShown = sent;
    // Sent before a broadcast that was shown from the message itself: older than the screen.
    return { payload, newest, stale: sent <= appliedAfter };
  }

  /**
   * Re-reads the view and tells whoever is listening. One fetch per state change, not per field.
   *
   * `quiet` is for a read nobody asked for because anything moved — only because a move *might*
   * have gone undelivered (#193). If the room is exactly where the screen already has it, nothing
   * is announced, so a phone that missed nothing does not repaint.
   */
  async function refresh(quiet = false, waits?: readonly number[], fresh = false): Promise<void> {
    const mine = generation;
    if (gone || me === null) return;
    // An end is final: no read starts after it.
    if (gone || finished || me === null) return;
    const { payload, newest, stale } = await readView(waits);
    if (gone || mine !== generation) return;
    if (finished) {
      lateReveal(payload, newest);
      return;
    }
    noteCount(countFrom(payload.count), "view");
    if (stale) readAfterStale(fresh);
    if (!newest || stale) return;
    if (quiet && held !== null && sameView(held, payload)) {
      held = payload;
      return;
    }
    announce(payload);
  }

  /**
   * A read dropped as stale saw the room before a broadcast that was shown from the message
   * (compute pass 2026-12). That broadcast is on the screen, but a later one may be lost, and a
   * live phone that has heard a broadcast makes no safety read; so one fresh read goes out, unless
   * a read sent after that broadcast is already on its way. Once: a fresh read that is itself
   * dropped as stale asks for nothing more, so a run of broadcasts cannot make it a loop.
   */
  function readAfterStale(fresh: boolean): void {
    if (fresh || readsSent > appliedAfter) return;
    if (gone || refused || finished || me === null) return;
    void refresh(true, undefined, true).catch(askAgainIfUnreachable);
  }

  /**
   * A read sent before the end that lands after it. The room it saw has gone, but a reveal in it
   * for the question this phone holds is the student's result for that question, and the end
   * screen counts it: the teacher who reveals and ends within one round trip must not leave the
   * last question out of the tally (as on `main`, where this read was applied before the end's).
   * Only that reveal is taken; the screen stays on the end.
   */
  function lateReveal(payload: ParticipantViewPayload, newest: boolean): void {
    const standing = held;
    if (!newest || standing === null || standing.item === null) return;
    if (payload.revealed === null || payload.revealed.itemId !== standing.item.id) return;
    const view = restated(payload, standing.state);
    if (sameView(standing, view)) return;
    announce(view);
  }

  /**
   * What a state message means, and whether it costs a request.
   *
   * The broadcast carries the whole `session_public_state` row, so a pause, a resume and an end
   * are already here in full and can be shown with no round trip at all — the item on the screen
   * has not changed, only what the room is doing with it. A new position or a
   * flipped reveal are different: the first is a different item and the second is a key, and both
   * live behind `/api/live/view`, where the server decides what this phone may hold (ADR 0003).
   *
   * A payload that is not a state row falls through to a fetch rather than being ignored: it is
   * the room telling this phone that *something* moved, and asking is always safe.
   */
  function onStateMessage(row: unknown): void {
    noteCount(countFrom((row as Record<string, unknown> | null)?.participant_count), "row");
    const next = publicStateFrom(row);
    const standing = held;
    // An end is final (compute pass 2026-12). Ending resets the reveal in the database
    // (`20261024000000_class_live_sessions.sql`), which is not a key to fetch, and an ended room's
    // view has no item, no answer and no key in it: the end screen is drawn from what this phone
    // already holds, so it is shown from the message, as a pause is.
    if (next !== null && standing !== null && next.status === "ended") {
      appliedAfter = readsSent;
      announce(restated(standing, next));
      return;
    }
    if (
      next !== null &&
      standing !== null &&
      next.position === standing.state.position &&
      next.reveal === standing.state.reveal
    ) {
      // Shown from the message: a read already on its way saw the room before this write.
      appliedAfter = readsSent;
      const view = restated(standing, next);
      // A row that changed nothing but the count (#426): the screen has nothing to draw anew.
      if (sameView(standing, view)) return;
      announce(view);
      return;
    }
    // A listener cannot await, and a failed refresh must not become an unhandled rejection in a
    // student's browser.
    void refresh().catch(askAgainIfUnreachable);
  }

  /**
   * Only a read that never got an answer is worth asking again for. A 401, a 409, a 429 or a 500
   * is the server answering, and asking again would get the same answer (#407).
   */
  function askAgainIfUnreachable(error: unknown): void {
    if (error instanceof Unreachable) keepAsking();
  }

  /**
   * Asks for the room again, further and further apart, after a read for a move failed even with
   * its own retries. A move is delivered once and Realtime replays nothing, so giving up here left
   * the phone on the last item until the host's next move; that could be the whole question.
   *
   * One of these runs at a time: the room it reads is the room now, whatever moves came since. It
   * stops when a read gets through — its own, or any read sent after it began — or when the phone
   * leaves or the server has finished with it.
   */
  function keepAsking(): void {
    if (asking || gone || refused || finished || me === null) return;
    asking = true;
    const mine = generation;
    const after = readsSent;
    void (async () => {
      try {
        for (let attempt = 0; ; attempt += 1) {
          const wait = Math.min(REFRESH_BACKOFF_MS * 2 ** attempt, REFRESH_BACKOFF_CAP_MS);
          await pause(wait * (0.5 + random()));
          if (gone || refused || finished || mine !== generation || newestShown > after) return;
          try {
            await refresh();
            return;
          } catch (error) {
            // Asked again on the next turn of the loop, unless the server answered.
            if (!(error instanceof Unreachable)) return;
          }
        }
      } finally {
        if (mine === generation) asking = false;
      }
    })();
  }

  /**
   * Whether the room should be read over HTTP on a timer: the socket is not up (still connecting,
   * blocked by the network, or down), or it is up but no read of the room has ever got through.
   * Not once the session has ended, nor once the server has finished with this phone.
   */
  function pollWanted(): boolean {
    if (gone || refused || finished || me === null) return false;
    if (held !== null && held.state.status === "ended") return false;
    return socket !== "live" || held === null;
  }

  /**
   * Reads the room over HTTP every `VIEW_POLL_MS` or so for as long as `pollWanted` says, so a
   * phone on a network that filters WebSockets still sees each question and can answer it. Each
   * read is one request and a quiet one: a room that has not moved repaints nothing.
   */
  function schedulePoll(delay: number = VIEW_POLL_MS * (0.875 + 0.25 * random())): void {
    if (pollTimer !== null || !pollWanted()) return;
    const mine = generation;
    pollTimer = setTimeout(() => {
      pollTimer = null;
      if (mine !== generation || !pollWanted()) return;
      void refresh(true, [])
        .catch(() => {})
        .finally(() => {
          if (mine === generation) schedulePoll();
        });
    }, delay);
  }

  function stopPolling(): void {
    stopSafety();
    if (pollTimer === null) return;
    clearTimeout(pollTimer);
    pollTimer = null;
  }

  /**
   * Whether the safety read is owed: the socket is live, a room is held, and no state broadcast has
   * been heard since the channel last joined. Never after the end, a refusal or a leave.
   */
  function safetyWanted(): boolean {
    if (gone || refused || finished || me === null) return false;
    if (held === null || held.state.status === "ended") return false;
    return socket === "live" && !heardBroadcast;
  }

  /**
   * Reads the room on the `SAFETY_READ_STEPS_MS` back-off while `safetyWanted` says (compute pass
   * 2026-12).
   * The broadcast is the only thing that moves a live phone, so a phone that never hears one would
   * otherwise sit on the room it read at the join. Each read is quiet: a room that has not moved
   * repaints nothing.
   */
  function scheduleSafety(): void {
    if (safetyTimer !== null || !safetyWanted()) return;
    const mine = generation;
    safetyTimer = setTimeout(
      () => {
        safetyTimer = null;
        if (mine !== generation || !safetyWanted()) return;
        safetyRound += 1;
        void refresh(true, [])
          .catch(() => {})
          .finally(() => {
            if (mine === generation) scheduleSafety();
          });
      },
      safetyStep(safetyRound) * (0.875 + 0.25 * random()),
    );
  }

  function stopSafety(): void {
    if (safetyTimer === null) return;
    clearTimeout(safetyTimer);
    safetyTimer = null;
  }

  /**
   * A read got through while the socket is down: the room is reachable, over HTTP, and this phone
   * can answer. Said once, as `"live"` with no rejoin, so the screen lets the student submit.
   */
  function readAnswered(): void {
    failedReads = 0;
    if (socket !== "down" || viaHttp || refused) return;
    viaHttp = true;
    notifyConnection("live", false);
  }

  /**
   * The last two reads did not get through either, and the socket is down: nothing is reaching
   * it. One is not enough (#481): a single poll lost on a busy network would take Submit away from
   * a student whose next read gets through. A 401 or an ended session is an answer, not a failed
   * read, and ends the room at once.
   */
  function readFailed(): void {
    failedReads += 1;
    if (socket !== "down" || !viaHttp || refused || failedReads < 2) return;
    viaHttp = false;
    notifyConnection("reconnecting", false);
  }

  function notifyConnection(status: RoomConnection, rejoined: boolean): void {
    for (const listener of [...connections]) listener(status, rejoined);
  }

  /**
   * The server will not issue this phone another channel token: its participant is gone, or its
   * session has ended (#149). The socket could only ever be refused from here on, and Realtime
   * would keep retrying it with a dead token, so the channel is closed and the screen is told —
   * `"refused"`, not `"reconnecting"`, because nothing is coming back. What the screen does about
   * it is its own business; `StudentRoom` asks the server for the page again.
   */
  function refuseForGood(): void {
    if (gone || refused) return;
    refused = true;
    stopPolling();
    notifyConnection("refused", false);
    const open = channel;
    channel = null;
    if (open !== null) void options.client.removeChannel(open).catch(() => {});
  }

  options.tokens?.onRefused(refuseForGood);

  async function openChannel(sessionId: string, entry: PresenceEntry): Promise<void> {
    await presentRealtimeToken(options.client);
    // A `leave` that landed while the token was being fetched: opening now would leave a channel
    // behind that nobody will ever remove. So would an end the entry's own read has shown.
    if (gone || finished) throw new LiveSessionError("not_joined");
    const opened = options.client.channel(liveTopic(sessionId), {
      // Private (#149): Realtime checks this socket's token against the `realtime.messages`
      // policies before it lets it in, so only a phone the server vouched for — for this session
      // and no other — hears the roster or can put a name in it. The token is the client's
      // `accessToken`; see `channelTokenSource.ts`.
      config: { private: true, presence: { key: entry.participantId } },
    });
    channel = opened;
    /**
     * The room's state, as the database broadcasts it on every write of the mirror row (compute
     * pass 2026-12). Not `postgres_changes`: that kept Realtime polling the database's change log
     * for as long as a class was in the room. The topic is this private channel, which only a phone
     * whose token names this session may read, the same audience the row's own policy allowed.
     */
    opened.on("broadcast", { event: LIVE_STATE_EVENT }, (message: { payload?: unknown }) => {
      if (gone || finished) return;
      // The pipeline works on this connection: the safety read is not needed until a rejoin.
      heardBroadcast = true;
      stopSafety();
      if (!order.take(message.payload)) return;
      onStateMessage(message.payload);
    });
    /*
     * No presence listener, on purpose (#426). Being seen by the host needs only `track` below.
     * Binding a listener is what makes realtime-js join with `presence.enabled` true and so ask
     * Realtime for the room's whole roster and every join and leave after it — on the order of
     * N squared messages as a class gathers, for one number on the waiting screen. That number
     * now comes from `participant_count` on the state broadcast above and from each read of the
     * view.
     *
     * The client is only half of it. Realtime turns presence on for a socket when it first
     * tracks, whatever it joined with, and then sends it presence wherever the `realtime.messages`
     * select policy lets it read presence; so since `20261016010000_room_count.sql` that policy no
     * longer lets a participant read it. See the migration's header.
     */

    /**
     * Settles when the channel first comes up, or when it first fails to.
     *
     * The flag matters more than it looks. `subscribe` is called again on every reconnect for the
     * life of the channel, and what a `SUBSCRIBED` means depends entirely on whether the entry
     * that is awaiting this promise has already been answered. If it has — because this is an
     * ordinary rejoin, **or because the first attempt failed before anything read the room** —
     * then Realtime has replayed nothing and nobody has fetched the item, so the only useful
     * thing to do is ask again. Keying that off "have we ever subscribed before" instead left a
     * phone whose socket came up late sitting on the server's first paint for the rest of the
     * class, with a banner that said it had reconnected.
     */
    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const answerEntry = (error?: Error) => {
        if (settled) return false;
        settled = true;
        if (error) reject(error);
        else resolve();
        return true;
      };

      opened.subscribe((status) => {
        // `finished`: this phone closed the channel itself, at the end, and nothing is coming back.
        if (gone || refused || finished) return;
        if (status === "SUBSCRIBED") {
          const opening = !settled;
          // A new connection: whether broadcasts reach it is to be heard again, from 20 s.
          heardBroadcast = false;
          safetyRound = 0;
          stopSafety();
          /**
           * One read of the room, as soon as the channel has joined: on the first join and on every
           * rejoin (#193, compute pass 2026-12). A broadcast is delivered from the moment the
           * channel is in, but a move made before then — while the socket was down, or between the
           * entry's own read and this join — was delivered to nobody, and Realtime replays
           * nothing. On the first join the entry has just read the room, so this one is quiet: a
           * room that has not moved repaints nothing. A rejoin's read shows what it reads, as it
           * always has. Asked again if it does not get through: it is the only read looking.
           */
          void refresh(opening).catch(askAgainIfUnreachable);
          // `then(..., reject)`, not `.then(...)`: a `track` that rejects — the socket dropping in
          // the moment after it subscribed — would otherwise leave this promise pending for ever.
          void opened.track(entry).then(() => {
            if (gone || refused) return;
            socket = "live";
            viaHttp = false;
            failedReads = 0;
            notifyConnection("live", !opening);
            scheduleSafety();
            // A rejoined channel carries none of the presence the old one held either, which is
            // why `track` above runs on every subscribe and not only the first.
            answerEntry();
          }, answerEntry);
          return;
        }
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          const was = socket;
          socket = "down";
          // A socket that was carrying the room until now: HTTP has to show it can before the
          // screen is told the room is reachable again.
          if (was === "live") viaHttp = false;
          // Realtime retries a blocked socket every few seconds. Once a read over HTTP has got
          // through, those retries failing again is not news to the screen.
          if (!viaHttp) notifyConnection("reconnecting", false);
          // Harmless once the promise has settled, which is the ordinary case for CLOSED.
          answerEntry(new Error(`The session's channel could not be opened (${status}).`));
          // The room is read over HTTP until the socket is back, the first time it fails at a
          // random moment inside one poll period: a class whose Wi-Fi blinked drops together, and
          // seventy first reads spread over a second would all land in that second (#481).
          if (was !== "down") {
            stopPolling();
            schedulePoll(VIEW_POLL_MS * random());
          } else {
            schedulePoll();
          }
        }
      });
    });
  }

  /**
   * Opens the channel for `identity` and reads the room once. Both entries end here.
   *
   * The read does not wait for the channel. A phone on a network that filters WebSockets never
   * gets a channel at all, and waiting for one left it on the server's first paint, with no
   * question, for the whole class. So the room is read over HTTP straight away, the channel comes
   * up when it can, and until it does the room is read over HTTP every few seconds.
   */
  async function enter(mine: number, identity: ResumedIdentity): Promise<StudentView> {
    me = identity;
    gone = false;
    finished = false;
    order.reset();
    heardBroadcast = false;
    announcedReveal = null;
    announcedPaced = new Set();
    held = null;
    count = null;
    countFromRow = false;
    socket = "connecting";
    viaHttp = false;
    failedReads = 0;
    notifyConnection("connecting", false);
    // Its failures are reported through `onConnection`, and Realtime retries by itself.
    void openChannel(identity.sessionId, {
      participantId: identity.participantId,
      displayName: identity.displayName,
      joinedAt: identity.joinedAt,
    }).catch(() => {});
    schedulePoll();
    return readAndAnnounce(mine);
  }

  /**
   * Reads the room for an entry and tells whoever is listening. If a newer read landed first —
   * the subscription came up while this one was in flight (#193) — that one is the room.
   */
  async function readAndAnnounce(mine: number): Promise<StudentView> {
    const { payload, newest, stale } = await readView();
    if (gone || mine !== generation) throw new LiveSessionError("not_joined");
    noteCount(countFrom(payload.count), "view");
    if (finished && held !== null) return studentView(held);
    if ((newest && !stale) || held === null) {
      announce(payload);
      return studentView(payload);
    }
    if (stale) readAfterStale(false);
    return studentView(held);
  }

  const studentView = (payload: ParticipantViewPayload): StudentView => ({
    state: payload.state,
    item: payload.item,
    answered: payload.answered,
    revealed: payload.revealed,
    ...(payload.set === undefined
      ? {}
      : { set: payload.set.map((entry) => entry.item), paced: payload.set }),
    ...(payload.record === undefined ? {} : { record: payload.record }),
  });

  function snapshot(joined: ParticipantCredentials, view: StudentView): ParticipantSnapshot {
    return {
      sessionId: joined.sessionId,
      code: joined.code,
      mode: joined.mode,
      participantId: joined.participantId,
      // This phone is in the session before any count has said so.
      count: Math.max(count ?? 1, 1),
      state: view.state,
      item: view.item,
      ...(view.set === undefined ? {} : { set: view.set }),
    };
  }

  return {
    async join(typedCode, identity): Promise<ParticipantSnapshot> {
      if (options.join === undefined) throw new LiveSessionError("not_joined");
      // Joining twice is the same join: an effect that re-runs must not put a second name in the
      // room. The name given the first time is the one the class sees.
      const already = credentials;
      if (already !== null) return snapshot(already, studentView(await requestView()));

      const displayName = readName(identity);
      const code = normalizeSessionCode(typedCode);
      // Something that could never be a code is answered here rather than over the network, the
      // same way `resolveSessionCode` does it (#128): it costs a round trip to be told what the
      // alphabet already says, and a malformed code cannot match a row.
      if (!isSessionCode(code)) throw new LiveSessionError("unknown_code");

      const mine = generation;
      const joined = await options.join(code, { ...identity, displayName });
      // Someone called `leave` while the join was in flight. Finishing now would put a name back
      // in a room the caller has left, and leave a channel open behind it.
      if (mine !== generation) throw new LiveSessionError("not_joined");

      credentials = joined;
      const view = await enter(mine, {
        sessionId: joined.sessionId,
        participantId: joined.participantId,
        displayName: joined.displayName,
        joinedAt: joined.joinedAt,
      });
      return snapshot(joined, view);
    },

    async resume(identity): Promise<StudentView> {
      // Resuming twice is the same resume, for the same reason joining twice is: an effect that
      // re-runs must not open a second channel on the same topic.
      // `readAndAnnounce` keeps the same guard every other awaiting path here keeps: a `leave`
      // that landed while this was in flight means there is nobody to tell.
      if (me !== null) return readAndAnnounce(generation);
      return enter(generation, identity);
    },

    async leave(): Promise<void> {
      generation += 1;
      gone = true;
      stopPolling();
      order.reset();
      asking = false;
      refused = false;
      socket = "connecting";
      viaHttp = false;
      failedReads = 0;
      views.clear();
      students.clear();
      counts.clear();
      reveals.clear();
      connections.clear();
      const open = channel;
      channel = null;
      credentials = null;
      me = null;
      held = null;
      count = null;
      countFromRow = false;
      if (open === null) return;
      // A socket that is already down cannot be told this name is going; the server drops the
      // presence entry with the connection anyway. Swallowed so that the channel is still removed
      // and so that a component's cleanup — which cannot await — has nothing to reject.
      try {
        await open.untrack();
      } catch {
        // Nothing to do: the entry goes with the connection.
      }
      await options.client.removeChannel(open);
    },

    onSessionState: (listener) => subscribe(views, listener),
    onStudentView: (listener) => subscribe(students, listener),
    onCount: (listener) => subscribe(counts, listener),
    onReveal: (listener) => subscribe(reveals, listener),
    onConnection: (listener) => subscribe(connections, listener),
    serverNow: () => Date.now() + offset,

    wake(): void {
      if (gone || refused || finished || me === null) return;
      // A read on its way will show the room, and one that just landed did.
      if (readsInFlight > 0 || Date.now() - lastReadAt < WAKE_GAP_MS) return;
      void refresh(true).catch(askAgainIfUnreachable);
    },

    async submit(itemId, response) {
      if (me === null) throw new LiveSessionError("not_joined");
      // #185: in a student-paced set the phone chooses the item, so it names its place. Looked up
      // from the set the server handed this phone; an id it was not handed is sent without one,
      // and the server refuses it as the item the room is not on.
      const position = held?.set?.find((entry) => entry.item.id === itemId)?.position;
      const sent = await call(`${base}${LIVE_ROUTES.submit}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(
          position === undefined ? { itemId, response } : { itemId, response, position },
        ),
        // A timed-out answer rejects like any other failure, so the student can send it again;
        // if the first one did land, the server answers the second with `already_answered`.
        signal: requestTimeout(),
      });
      // As from the view: the only 401 is the database saying this phone is nobody (#407), as a
      // phone whose member joined again on another device is (ADR 0013).
      if (sent.status === 401) refuseForGood();
      if (!sent.ok) throw await asError(sent);
      const ack = (await sent.json()) as SubmitAckPayload;
      return { itemId: ack.itemId, submittedAt: ack.submittedAt };
    },
  };
}

/** A read of the view that got no answer at all, after its retries (#407). */
class Unreachable extends Error {
  constructor() {
    super("The session could not be reached.");
  }
}

/**
 * Turns a refused response back into the refusal the rest of the app speaks. A body without a
 * recognised code is a fault, not a refusal, and is thrown as an ordinary error so it shows up as
 * one rather than as a sentence in a student's face.
 */
async function asError(response: Response): Promise<Error> {
  let body: Partial<RefusalPayload> | null = null;
  try {
    body = (await response.json()) as Partial<RefusalPayload>;
  } catch {
    body = null;
  }
  const refusal = body?.refusal;
  if (typeof refusal === "string" && refusal in LIVE_REFUSALS) {
    return new LiveSessionError(refusal as LiveRefusal);
  }
  return new Error(`The session refused that request (${response.status}).`);
}
