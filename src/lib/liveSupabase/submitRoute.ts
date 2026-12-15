/**
 * `POST /api/live/submit` — a participant answers the item the room is on.
 *
 * ADR 0003: scoring runs on the server and the client never holds the key. So this route, and not
 * the browser, reads the item with its key, scores it through `scoreSubmission` — **the** scoring
 * entry point (#56); there is no second one — and writes the marks down. What comes back is the
 * acknowledgement and nothing else: `{ itemId, submittedAt }`. Not the score, not the key, not the
 * rationale. Those reach the participant through `/api/live/view` when the host reveals, which is
 * the only moment they are allowed to.
 *
 * The room's state is checked twice, by `begin_session_submission` before the scoring and by
 * `record_session_response` in the same statement as the insert. That is not belt and braces: a
 * host can reveal or advance while an answer is in flight, and only the second check is in the
 * same statement as the write, so only the second one can actually decide.
 *
 * ## Two round trips
 *
 * A submit used to be four calls in a row: `resume_participant`, `begin_session_submission`, a
 * select of the item, and `record_session_response`. The first three are now one,
 * `begin_live_submission` (20261215020000_live_submit_begin.sql), which matches the token the way
 * `resume_participant` does, calls `begin_session_submission` itself and answers with the item
 * row it names. The scoring and the write are unchanged.
 *
 * As on the view route (#407), **the app deploys before the migration is pushed**: a database
 * that has never heard of the function says so with PGRST202, having run nothing, and the route
 * then makes the three calls it always made. It remembers that for a minute.
 *
 * The refusals are the same, in the same order. The one function is called only once the body
 * has been read and checked, so a malformed or oversized answer charges nobody's limit, as
 * before; and since the participant used to be checked before the body, a body that fails those
 * checks asks `verify` first, so a request that is nobody's is still a 401 and never a 400.
 */
import { MAX_ITEM_PAYLOAD_BYTES, withinItemSizeLimit } from "@/lib/authoring/payloadSize";
import { SUBMIT_ERRORS, parseSubmission, scoreSubmission } from "@/lib/ngn/submit";
import { fromItemRow, type ItemRow } from "@/lib/supabase/itemRows";
import type { Json } from "@/lib/supabase/database.types";
import {
  LIVE_ROUTE_ERRORS,
  asRefusal,
  fail,
  faultResponse,
  refuse,
  reportLiveFault,
  readParticipantToken,
  routeOf,
  unavailable,
  type LiveRouteDeps,
  type VerifiedParticipant,
} from "./routeDeps";
import { isBeforeRevealMigration } from "./scoredReveal";
import { NO_STORE_HEADERS, type SubmitAckPayload } from "./wire";

const ITEM_COLUMNS = "type, cjmm_step, tags, version, content, answer_key, rationale, scoring";

/** What the submission route needs: the live routes' own, and a clock for the fallback. */
export interface SubmitRouteDeps extends LiveRouteDeps {
  /**
   * Asked only when `begin_live_submission` cannot be used: against a database without it, and
   * for a body that fails its checks (see "Two round trips" above).
   */
  verify: LiveRouteDeps["verify"];
  /** The server's clock, for remembering a missing function. Injectable for the tests. */
  now?: () => number;
}

/** PostgREST found no function by that name and those arguments, and ran nothing. */
const FUNCTION_NOT_FOUND = "PGRST202";
/** How long a missing `begin_live_submission` is taken as still missing before it is asked again. */
const REPROBE_MS = 60_000;
/** When `begin_live_submission` may next be tried, in epoch ms. Per server process. */
let functionMissingUntil = 0;

/** Forgets that the function was missing. For the tests, which share this module. */
export function forgetMissingSubmitFunction(): void {
  functionMissingUntil = 0;
}

/** What the route reads before scoring: who is asking, where the room is, and the item row. */
type Begun =
  | {
      ok: true;
      participant: VerifiedParticipant;
      position: number;
      itemRowId: string;
      row: unknown;
    }
  | { ok: false; response: Response };

/** A submission body that passed its checks. */
interface Submission {
  itemId: string;
  response: unknown;
  position: number | undefined;
}

export async function submitSessionResponse(
  request: Request,
  deps: SubmitRouteDeps,
): Promise<Response> {
  // JSON only, so a cross-site form post (text/plain, urlencoded) cannot reach the scorer.
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return refuse("malformed");
  }

  // Shape only, and it decides one thing: a request with no token is not worth a round trip. The
  // production verifier answers such a request the same way without asking the database.
  const token = readParticipantToken(request);
  if (token === null) return refuse("not_joined");

  const read = await readSubmission(request);
  if (!read.ok) {
    // The participant was checked before the body when this was four calls, so a request that is
    // nobody's is still told that first, and a database that did not answer is still a 503.
    const verified = await deps.verify(request);
    if (!verified.ok) {
      return verified.reason === "unavailable" ? unavailable() : refuse("not_joined");
    }
    return read.response;
  }
  const { itemId, response, position } = read.submission;

  const begun = await beginSubmission(request, deps, token, position);
  if (!begun.ok) return begun.response;
  const { participant } = begun;
  const faulted = (call: string, error: unknown, status: number): Response => {
    reportLiveFault({
      route: routeOf(request),
      call,
      sessionId: participant.sessionId,
      error,
      status,
    });
    return faultResponse(status);
  };

  if (!begun.row) return fail(409, LIVE_ROUTE_ERRORS.unplayable);
  const stored = fromItemRow(begun.row as ItemRow);
  if (!stored.ok) return fail(409, LIVE_ROUTE_ERRORS.unplayable);
  const opening = { item_position: begun.position, item_id: begun.itemRowId };

  // The room moved on between this page rendering the item and this answer arriving.
  if (stored.value.id !== itemId) return refuse("wrong_item");

  const parsed = parseSubmission({ response }, stored.value.type);
  if (!parsed.ok) {
    return refuse(parsed.error === SUBMIT_ERRORS.wrongType ? "wrong_type" : "malformed");
  }

  // The key, the rationale and the scoring come back with the score and stay in this function.
  const { score, ...reveal } = scoreSubmission(stored.value, parsed.response);

  const args = {
    target_session: participant.sessionId,
    participant: participant.participantId,
    at_position: opening.item_position,
    target_item: opening.item_id,
    answer: parsed.response as unknown as Json,
    earned: score.points,
    possible: score.maxPoints,
    scoring_model: score.model,
    marks: score.breakdown as unknown as Json,
    row_groups: (score.groups ?? null) as unknown as Json,
  };
  // The key the marks were computed from is written beside them, so the reveal draws them against
  // it even if the author edits the item before then. A database without the column yet (the
  // migration is pushed after the deploy) takes the answer without it; see `scoredReveal.ts`.
  let {
    data: written,
    error: writeError,
    status: writeStatus,
  } = await deps.service.rpc("record_session_response", {
    ...args,
    scored_reveal: reveal as unknown as Json,
  });
  if (isBeforeRevealMigration(writeError)) {
    ({
      data: written,
      error: writeError,
      status: writeStatus,
    } = await deps.service.rpc("record_session_response", args));
  }
  if (writeError) return faulted("record_session_response", writeError, writeStatus);
  const record = written?.[0];
  if (!record) return fail(500, LIVE_ROUTE_ERRORS.failed);
  const writeRefusal = asRefusal(record.refusal);
  if (writeRefusal !== null) return refuse(writeRefusal);
  if (!record.submitted_at) return fail(500, LIVE_ROUTE_ERRORS.failed);

  const payload: SubmitAckPayload = {
    itemId: stored.value.id,
    // The session's clock, not the participant's: a phone with a wrong time still lands in order.
    submittedAt: Date.parse(record.submitted_at),
  };
  return Response.json(payload, { headers: NO_STORE_HEADERS });
}

/** Reads and checks the body, as the route always has, before anything is charged. */
async function readSubmission(
  request: Request,
): Promise<{ ok: true; submission: Submission } | { ok: false; response: Response }> {
  const no = (response: Response) => ({ ok: false as const, response });
  // A declared oversized body is refused before it is read; the parsed check below catches a
  // truthful content-length that still describes something enormous.
  if (Number(request.headers.get("content-length") ?? 0) > MAX_ITEM_PAYLOAD_BYTES) {
    return no(fail(413, LIVE_ROUTE_ERRORS.tooLarge));
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return no(refuse("malformed"));
  }
  if (!withinItemSizeLimit(body)) return no(fail(413, LIVE_ROUTE_ERRORS.tooLarge));
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return no(refuse("malformed"));
  }

  const { itemId, response, position } = body as {
    itemId?: unknown;
    response?: unknown;
    position?: unknown;
  };
  // The item's own id, not the row's: what a browser holds is the item `/api/live/view` gave it,
  // and `items.id` is a uuid the participant never sees. The two are compared once the row has
  // been read and reassembled.
  if (typeof itemId !== "string" || itemId === "" || itemId.length > 128) {
    return no(refuse("malformed"));
  }
  // #185: which item of a student-paced set this answers, by its place. Optional, because an
  // instructor-paced room is on one item and the database ignores it there.
  if (position !== undefined && !isPosition(position)) return no(refuse("malformed"));
  return { ok: true, submission: { itemId, response, position } };
}

/**
 * Who is asking, whether the room takes the answer, and the item row with its key: by
 * `begin_live_submission` in one call, or, against a database without it, by the three calls it
 * replaced.
 */
async function beginSubmission(
  request: Request,
  deps: SubmitRouteDeps,
  token: { sessionId: string; participantId: string; secret: string },
  position: number | undefined,
): Promise<Begun> {
  const now = deps.now?.() ?? Date.now();
  if (now < functionMissingUntil) return beginInThreeCalls(request, deps, position);

  const { data, error, status } = await deps.service.rpc("begin_live_submission", {
    target_participant: token.participantId,
    target_session: token.sessionId,
    presented_secret: token.secret,
    ...(position === undefined ? {} : { requested_position: position }),
  });
  if (error?.code === FUNCTION_NOT_FOUND) {
    functionMissingUntil = now + REPROBE_MS;
    return beginInThreeCalls(request, deps, position);
  }
  if (error) {
    reportLiveFault({
      route: routeOf(request),
      call: "begin_live_submission",
      sessionId: token.sessionId,
      error,
      status,
    });
    return { ok: false, response: faultResponse(status) };
  }
  const opening = data?.[0];
  // The database looked, and this token is nobody's: unknown, tampered, for another session, or
  // for a participant or a session that is gone. The 401 `resume_participant` led to.
  if (!opening) return { ok: false, response: refuse("not_joined") };
  const refused = openingRefusal(opening);
  if (refused !== null) return { ok: false, response: refused };
  return {
    ok: true,
    participant: { sessionId: token.sessionId, participantId: token.participantId },
    position: opening.item_position,
    itemRowId: opening.item_id,
    row: opening.submit_item ?? null,
  };
}

/** The route as it was before `begin_live_submission`, for a database the migration has not reached. */
async function beginInThreeCalls(
  request: Request,
  deps: SubmitRouteDeps,
  position: number | undefined,
): Promise<Begun> {
  // #407: a database that did not answer has not said this person left the room, so that is a
  // 503 and not the `not_joined` a phone would show as "you have not joined this session".
  const verified = await deps.verify(request);
  if (!verified.ok) {
    return {
      ok: false,
      response: verified.reason === "unavailable" ? unavailable() : refuse("not_joined"),
    };
  }
  const { participant } = verified;
  const faulted = (call: string, error: unknown, status: number): Begun => {
    reportLiveFault({
      route: routeOf(request),
      call,
      sessionId: participant.sessionId,
      error,
      status,
    });
    return { ok: false, response: faultResponse(status) };
  };

  // Charges this participant's rate limit and answers what the room is on, in one round trip. A
  // flood of unreadable answers costs a counter update rather than a scoring pass.
  const {
    data: opened,
    error: openError,
    status: openStatus,
  } = await deps.service.rpc("begin_session_submission", {
    target_session: participant.sessionId,
    participant: participant.participantId,
    ...(position === undefined ? {} : { requested_position: position }),
  });
  if (openError) return faulted("begin_session_submission", openError, openStatus);
  const opening = opened?.[0];
  if (!opening) return { ok: false, response: fail(500, LIVE_ROUTE_ERRORS.failed) };
  const refused = openingRefusal(opening);
  if (refused !== null) return { ok: false, response: refused };

  const {
    data: row,
    error: itemError,
    status: itemStatus,
  } = await deps.service.from("items").select(ITEM_COLUMNS).eq("id", opening.item_id).maybeSingle();
  if (itemError) return faulted("items", itemError, itemStatus);
  return {
    ok: true,
    participant,
    position: opening.item_position,
    itemRowId: opening.item_id,
    row: row ?? null,
  };
}

/**
 * The refusal `begin_session_submission` answered with, whichever way it was called, as a
 * response; or null when the room takes the answer.
 */
function openingRefusal(opening: {
  refusal: string | null;
  item_position: number | null;
  item_id: string | null;
}): Response | null {
  const refusal = asRefusal(opening.refusal);
  if (refusal !== null) return refuse(refusal);
  // A `returns table` function carries no nullability into the generated types, so these are
  // checked for emptiness rather than compared with null: a refused call really does answer with
  // nulls here, whatever the type says.
  if (!opening.item_id || !opening.item_position) return refuse("wrong_item");
  return null;
}

/** A place in a set: a whole number `sessions.current_position`'s smallint could hold. */
function isPosition(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 32_767;
}
