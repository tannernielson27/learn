import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/lib/supabase/database.types";
import {
  ClaudeCallError,
  callStructured,
  createClaudeClient,
  type ClaudeFailureCode,
  type MessagesClient,
  type StructuredAnswer,
} from "@/lib/ai/claude";
import {
  NO_USAGE,
  addUsage,
  aiImportEnabled,
  costOf,
  type AiEnv,
  type Usage,
} from "@/lib/ai/config";
import { EXTRACT_MAX_TOKENS, MAX_ENTRIES_PER_BATCH } from "./config";
import { planExtraction } from "./extract";
import { extractCaseStudy, extractQuestions, regionsOf, type UnitCall } from "./extractQuestions";
import { extractPdfPages } from "./files/pdf";
import type { ChunkPayload, PreparedChunk, PreparedFile } from "./files/prepare";
import { loadCheckedFile, type FileFailure, type FileRef } from "./files/store";
import { estimatePages, joinTextParts } from "./files/text";
import { reserveUsage, settleUsage, type UsageRpc } from "@/lib/ai/ledger";
import { estimateCallCost } from "./chunkCost";
import { mergeSegments, type MergedQuestion } from "./merge";
import { takeExtractCall, type ParseAllowance } from "./parseLimit";
import { POSITIONS_PER_FILE } from "./places";
import { loadFileSegments, type FileSegments, type FileSegmentsResult } from "./segmentStore";
import { formatReason, type StagedEntry } from "./stage";
import { cutEnd } from "./textCut";

/**
 * One extract unit (#343): the request #345's browser makes once every chunk of a file has its
 * segments, one unit at a time (`units` in each answer says how many there are). In order, and
 * each step refuses before the next one spends anything:
 *
 * 1. `AI_IMPORT_ENABLED=false` (or no key) refuses.
 * 2. The teacher's extract requests are counted (`ai_import_extract`, fails closed).
 * 3. Every chunk's segments are read back and merged; the unit is planned again from them.
 * 4. Questions already staged are skipped (a unit sent twice stages nothing twice), and the batch
 *    stops at 150 entries: the rest are reported as `overLimit`, with no call made for them.
 * 5. The file is read back through `loadCheckedFile` (its hash), and each call is reserved under
 *    the workspace's cap first and settled once after, with no pages: the segment pass counted
 *    them.
 * 6. The entries are inserted; one already there (the same batch and place) is left as it is.
 *
 * A case study group is one unit: its steps two to a call and its charts in one more, all at
 * once, assembled by #344 (`extractCaseStudy`). It is staged whole or not at all. When every
 * unit of every file is done, `finishExtraction` flags duplicates and records the source matter.
 *
 * The caller has checked that `userId` authors `orgId`, and takes both from the session.
 */

type Client = SupabaseClient<Database>;

// Kept here for the modules that have always imported it from this one; it lives in `places.ts`.
export { POSITIONS_PER_FILE };

export interface StagedRow {
  chunk_id: string | null;
  position: number;
  kind: "item" | "case_study";
  type: string | null;
  status: string;
  reasons: string[];
  source_excerpt: string;
  draft: Json | null;
  item: Json | null;
  group_key: string | null;
  step: number | null;
}

export interface ExtractUnitDeps {
  env?: AiEnv;
  /** Built only once every check before the call has passed. */
  client: () => MessagesClient;
  usageRpc: UsageRpc;
  takeExtractCall: (userId: string) => Promise<ParseAllowance>;
  loadSegments: (ref: FileRef) => Promise<FileSegmentsResult>;
  loadFile: (ref: FileRef) => ReturnType<typeof loadCheckedFile>;
  /** The file's place among its batch's files, from 0; null when it is not in the batch. */
  filePlace: (ref: FileRef) => Promise<number | null | "unavailable">;
  /** The places already staged in the batch, and how many entries it has. */
  stagedPlaces: (
    ref: FileRef,
  ) => Promise<{ count: number; positions: Set<number> } | "unavailable">;
  /** `not_found`: the file is no longer part of the import, so nothing was staged from it. */
  insertEntries: (ref: FileRef, rows: StagedRow[]) => Promise<"ok" | "unavailable" | "not_found">;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

export interface ExtractUnitRequest extends FileRef {
  userId: string;
  /** `ExtractUnit.index`, from 0. */
  unit: number;
  /**
   * The file's segments and place as the route's already-staged check read them moments ago, so
   * they are not read twice. Staged places are always read again: another request may have
   * staged the unit between that check and the claim.
   */
  read?: UnitReads;
}

/** What `unitState` read, passed on to `extractUnit` (A5). */
export interface UnitReads {
  segments: FileSegments;
  place: number;
}

export type ExtractUnitResult =
  | {
      ok: true;
      /** How many units the file has. */
      units: number;
      staged: StagedEntry[];
      /** Questions of this unit that were staged by an earlier request. */
      alreadyStaged: number;
      /** Questions of this unit past the batch's 150 entries, not extracted. */
      overLimit: number;
      usage: Usage;
      costUsd: number;
    }
  | { ok: false; code: "disabled" | "rate_limited" | "unavailable" | "incomplete" }
  | { ok: false; code: "cap_reached"; remainingUsd: number; remainingPages: number | null }
  | { ok: false; code: FileFailure["code"] }
  | { ok: false; code: "claude_failed"; reason: ClaudeFailureCode };

/** A reservation the ledger refused, thrown out of a call. */
export class Refused extends Error {
  constructor(readonly result: Extract<ExtractUnitResult, { ok: false }>) {
    super("the reservation was refused");
  }
}

/**
 * A Claude call reserved under the workspace's cap first and settled once after, with no pages
 * (the segment pass counted them). A refused reservation throws `Refused`; `spent` hears every
 * call's real usage, failed calls included.
 */
export function reservedCall(
  deps: Pick<ExtractUnitDeps, "usageRpc" | "sleep" | "random">,
  ref: FileRef,
  client: MessagesClient,
  document: { payload: ChunkPayload; pages: number },
  spent: (usage: Usage) => void,
): UnitCall {
  return async (body) => {
    const reservation = await reserveUsage(deps.usageRpc, {
      orgId: ref.orgId,
      batchId: ref.batchId,
      pages: 0,
      costUsd: estimateCallCost(
        document.payload,
        document.pages,
        EXTRACT_MAX_TOKENS,
        JSON.stringify(body.content.at(-1) ?? "").length,
      ),
    });
    if (!reservation.ok) {
      throw new Refused(
        reservation.reason === "cap_reached"
          ? {
              ok: false,
              code: "cap_reached",
              remainingUsd: reservation.remainingUsd,
              remainingPages: reservation.remainingPages,
            }
          : { ok: false, code: reservation.reason },
      );
    }
    let answer: StructuredAnswer;
    try {
      answer = await callStructured(client, body, { sleep: deps.sleep, random: deps.random });
    } catch (error) {
      const usage = error instanceof ClaudeCallError ? error.usage : NO_USAGE;
      spent(usage);
      await settleUsage(deps.usageRpc, reservation.reservationId, { pages: 0, usage });
      throw error;
    }
    spent(answer.usage);
    await settleUsage(deps.usageRpc, reservation.reservationId, {
      pages: 0,
      usage: answer.usage,
    });
    return answer;
  };
}

/** Text chunks as one text, each joined to the one before by what was cut from between them. */
function joinedText(chunks: readonly PreparedChunk[]): string {
  return joinTextParts(
    chunks.map((chunk) => ({
      position: chunk.position,
      text: chunk.text ?? "",
      gapBefore: chunk.gapBefore,
    })),
  );
}

/** What Claude reads for questions read from `chunks`: their text joined, or their pages. */
export async function unitPayload(
  bytes: Uint8Array,
  prepared: PreparedFile,
  chunks: readonly number[],
): Promise<{ payload: ChunkPayload; pages: number }> {
  const parts = prepared.chunks.filter((chunk) => chunks.includes(chunk.position));
  if (parts.length === 0) throw new Error("the unit has no chunk");
  if (parts.every((chunk) => chunk.text !== null)) {
    // #592: joined with nothing, a question across two chunks read "...oxygenThe nurse...".
    const text = joinedText(parts);
    return { payload: { type: "text", text }, pages: estimatePages(text.length) };
  }
  const from = Math.min(...parts.map((chunk) => chunk.pageFrom ?? Infinity));
  const to = Math.max(...parts.map((chunk) => chunk.pageTo ?? -Infinity));
  return {
    payload: { type: "pdf", bytes: await extractPdfPages(bytes, from, to) },
    pages: to - from + 1,
  };
}

const MAX_DRAFT_CHARS = 200_000;

/** A staged entry as an `ai_import_entries` row. */
export function rowOf(
  entry: StagedEntry,
  base: number,
  chunkIds: ReadonlyMap<number, string>,
): StagedRow {
  const draft =
    entry.draft !== null &&
    entry.draft !== undefined &&
    JSON.stringify(entry.draft).length <= MAX_DRAFT_CHARS
      ? (entry.draft as Json)
      : null;
  return {
    chunk_id: chunkIds.get(entry.chunk) ?? null,
    position: base + entry.position,
    kind: entry.kind,
    type: entry.type,
    status: entry.status,
    reasons: entry.reasons.map(formatReason),
    // Cut on a whole character: half of one is refused by the database (`textCut.ts`).
    source_excerpt: cutEnd(entry.sourceExcerpt, 20_000),
    draft,
    item: (entry.item as Json | null) ?? null,
    group_key: entry.group ? cutEnd(entry.group.title, 80) || null : null,
    step: entry.group?.step ?? null,
  };
}

/**
 * A text file as it was before it was cut into chunks, for finding each question's part of it;
 * null for a PDF. The chunks are joined by what was cut from between them (#592), so a question
 * that opens a chunk still has the blank line before it and is found there.
 */
export function wholeText(prepared: PreparedFile): string | null {
  if (prepared.kind === "pdf") return null;
  return joinedText(prepared.chunks);
}

interface Planned {
  units: number;
  questions: MergedQuestion[];
  all: MergedQuestion[];
  call: boolean;
  caseStudy: string | null;
  chunkIds: Map<number, string>;
}

async function plan(
  deps: ExtractUnitDeps,
  ref: FileRef,
  unit: number,
  read: FileSegments | undefined,
): Promise<Planned | Extract<ExtractUnitResult, { ok: false }>> {
  let loaded: FileSegments;
  if (read) {
    loaded = read;
  } else {
    const result = await deps.loadSegments(ref);
    if (!result.ok) return { ok: false, code: result.code };
    loaded = result;
  }
  const merged = mergeSegments(loaded.segments).questions;
  const units = planExtraction(merged);
  const chosen = units[unit];
  if (!chosen) return { ok: false, code: "not_found" };
  const questions = merged.filter((question) => chosen.positions.includes(question.position));
  return {
    units: units.length,
    questions,
    all: merged,
    call: chosen.call,
    caseStudy: chosen.caseStudy,
    chunkIds: loaded.chunkIds,
  };
}

export async function extractUnit(
  deps: ExtractUnitDeps,
  request: ExtractUnitRequest,
): Promise<ExtractUnitResult> {
  if (!aiImportEnabled(deps.env)) return { ok: false, code: "disabled" };
  const allowance = await deps.takeExtractCall(request.userId);
  if (allowance !== "ok") return { ok: false, code: allowance };

  const ref: FileRef = { orgId: request.orgId, batchId: request.batchId, fileId: request.fileId };
  const planned = await plan(deps, ref, request.unit, request.read?.segments);
  if ("ok" in planned) return planned;
  const place = request.read?.place ?? (await deps.filePlace(ref));
  if (place === "unavailable") return { ok: false, code: "unavailable" };
  if (place === null) return { ok: false, code: "not_found" };
  const base = place * POSITIONS_PER_FILE;
  const staged = await deps.stagedPlaces(ref);
  if (staged === "unavailable") return { ok: false, code: "unavailable" };

  const isStaged = (q: MergedQuestion) => staged.positions.has(base + q.position);
  // A case study group is staged whole or not at all: one entry may stand for all six steps.
  const fresh =
    planned.caseStudy !== null && planned.questions.some(isStaged)
      ? []
      : planned.questions.filter((q) => !isStaged(q));
  const room = Math.max(0, MAX_ENTRIES_PER_BATCH - staged.count);
  const questions = planned.caseStudy !== null && room > 0 ? fresh : fresh.slice(0, room);
  const done = (entries: StagedEntry[], usage: Usage, dropped = 0): ExtractUnitResult => ({
    ok: true,
    units: planned.units,
    staged: entries,
    alreadyStaged: planned.questions.length - fresh.length,
    overLimit: fresh.length - questions.length + dropped,
    usage,
    costUsd: costOf(usage),
  });
  if (questions.length === 0) return done([], NO_USAGE);

  let entries: StagedEntry[];
  let usage = NO_USAGE;
  if (!planned.call) {
    entries = await extractQuestions(
      () => Promise.reject(new Error("a unit with no NGN type makes no call")),
      questions,
      { payload: { type: "text", text: "" }, kind: "md", sourceText: null },
      new Map(),
    );
  } else {
    const loaded = await deps.loadFile(ref);
    if (!loaded.ok) return { ok: false, code: loaded.code };
    let document: Awaited<ReturnType<typeof unitPayload>>;
    try {
      // A standalone unit shares its chunks; a case study reads every chunk its steps came from.
      const chunks = [...new Set(questions.flatMap((question) => question.chunks))];
      document = await unitPayload(loaded.bytes, loaded.prepared, chunks);
    } catch {
      return { ok: false, code: "unavailable" };
    }
    let client: MessagesClient;
    try {
      client = deps.client();
    } catch (error) {
      const reason = error instanceof ClaudeCallError ? error.code : "not_configured";
      return { ok: false, code: "claude_failed", reason };
    }

    const call = reservedCall(deps, ref, client, document, (spent) => {
      usage = addUsage(usage, spent);
    });

    const unitDocument = {
      payload: document.payload,
      kind: loaded.prepared.kind,
      sourceText: wholeText(loaded.prepared),
    };
    const regions = regionsOf(planned.all, unitDocument.sourceText);
    try {
      entries =
        planned.caseStudy === null
          ? await extractQuestions(call, questions, unitDocument, regions)
          : await extractCaseStudy(call, planned.caseStudy, questions, unitDocument, regions);
    } catch (error) {
      if (error instanceof Refused) return error.result;
      const reason = error instanceof ClaudeCallError ? error.code : "connection";
      return { ok: false, code: "claude_failed", reason };
    }
  }

  // A split case study group may stage more entries than there is room for.
  const kept = entries.slice(0, room);
  const rows = kept.map((entry) => rowOf(entry, base, planned.chunkIds));
  const inserted = await deps.insertEntries(ref, rows);
  if (inserted !== "ok") return { ok: false, code: inserted };
  return done(kept, usage, entries.length - kept.length);
}

const logged = (step: string, error: { code?: string } | null) => {
  // The code and nothing else: never an entry, which holds the document's words and keys.
  console.error(`[ai-import] ${step} failed`, { code: error?.code ?? null });
};

/** The production wiring, on the service-role client. */
export function extractUnitDeps(service: Client): ExtractUnitDeps {
  return {
    client: () => createClaudeClient(),
    // supabase-js types `rpc` per call; the ledger types its two calls itself.
    usageRpc: ((name: "settle_ai_usage", args: never) =>
      service.rpc(name, args)) as unknown as UsageRpc,
    takeExtractCall: (userId) => takeExtractCall(userId),
    loadSegments: (ref) => loadFileSegments(service, ref),
    loadFile: (ref) => loadCheckedFile(service, ref),
    filePlace: async (ref) => {
      const { data, error } = await service
        .from("ai_import_files")
        .select("id")
        .eq("batch_id", ref.batchId)
        .eq("org_id", ref.orgId)
        .order("created_at")
        .order("id");
      if (error) {
        logged("reading a batch's files", error);
        return "unavailable";
      }
      const place = (data ?? []).findIndex((row) => row.id === ref.fileId);
      return place < 0 ? null : place;
    },
    stagedPlaces: async (ref) => {
      const { data, error } = await service
        .from("ai_import_entries")
        .select("position")
        .eq("batch_id", ref.batchId)
        .eq("org_id", ref.orgId);
      if (error) {
        logged("reading a batch's entries", error);
        return "unavailable";
      }
      const positions = new Set((data ?? []).map((row) => row.position));
      return { count: positions.size, positions };
    },
    insertEntries: async (ref, rows) => {
      // #591: a unit can take a minute, and the teacher may have removed the file meanwhile. The
      // file is read again here so that almost nothing is staged from a removed file; what still
      // slips between this read and the insert is left out by every reader (`places.ts`).
      const file = await service
        .from("ai_import_files")
        .select("status")
        .eq("id", ref.fileId)
        .eq("batch_id", ref.batchId)
        .eq("org_id", ref.orgId)
        .maybeSingle();
      if (file.error) {
        logged("reading a file before staging", file.error);
        return "unavailable";
      }
      if (file.data?.status !== "ready") return "not_found";
      const { error } = await service.from("ai_import_entries").upsert(
        rows.map((row) => ({ ...row, batch_id: ref.batchId, org_id: ref.orgId })),
        { onConflict: "batch_id,position", ignoreDuplicates: true },
      );
      if (error) {
        logged("staging entries", error);
        return "unavailable";
      }
      return "ok";
    },
  };
}
