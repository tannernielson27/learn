import type Anthropic from "@anthropic-ai/sdk";
import { PDFDocument } from "@cantoo/pdf-lib";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MessagesClient } from "@/lib/ai/claude";
import { extractRequest } from "./extract";
import { extractUnit, type ExtractUnitDeps } from "./extractUnit";
import { extractPdfPages } from "./files/pdf";
import { prepareFile, type PreparedFile } from "./files/prepare";
import type { UsageRpc } from "@/lib/ai/ledger";
import { mergeSegments } from "./merge";
import { readSegment } from "./segment";
import { segmentChunk, type SegmentChunkDeps } from "./segmentChunk";
import { splitPages } from "./segmentSplit";
import { COURSE_ACTIVITY, activityExtraction, activitySegment } from "./testing/extractRecordings";
import { reply } from "@/lib/ai/testing/messages";

/**
 * A3 (load once) and A8 (encode once), on a fixture PDF: how many times one request loads the
 * PDF and base64-encodes its pages, and that what it slices and sends is the same bytes as
 * cutting each range from a freshly loaded document (what every slice did before).
 */

afterEach(() => vi.restoreAllMocks());

const ENV = { ANTHROPIC_API_KEY: "sk-ant-test" };
const REF = { orgId: "org-1", batchId: "batch-1", fileId: "file-1", userId: "teacher-1" };

const corpusPdf = () =>
  new Uint8Array(
    readFileSync(
      path.resolve(
        import.meta.dirname,
        "../../../test/ai-import/corpus/12-sixty-question-bank.pdf",
      ),
    ),
  );

const sha = (value: Uint8Array | string) => createHash("sha256").update(value).digest("hex");

/** Pages cut as they were before A3: each range from a document loaded for it alone. */
async function freshSlice(bytes: Uint8Array, from: number, to: number): Promise<Uint8Array> {
  const source = await PDFDocument.load(bytes, {
    updateMetadata: false,
    throwOnInvalidObject: false,
  });
  const chunk = await PDFDocument.create({ updateMetadata: false });
  const pages = await chunk.copyPages(
    source,
    Array.from({ length: to - from + 1 }, (_, i) => from - 1 + i),
  );
  for (const page of pages) chunk.addPage(page);
  return chunk.save();
}

/** Counts `PDFDocument.load` and base64 encodes, and lets both through. */
function counters() {
  const loads = vi.spyOn(PDFDocument, "load");
  const toString = Buffer.prototype.toString;
  let encodes = 0;
  const counted = function (this: Buffer, ...args: unknown[]) {
    if (args[0] === "base64") encodes += 1;
    return toString.apply(this, args as Parameters<Buffer["toString"]>);
  };
  vi.spyOn(Buffer.prototype, "toString").mockImplementation(counted as never);
  return { loads: () => loads.mock.calls.length, encodes: () => encodes };
}

const allowAll = (async (name: string) =>
  name === "reserve_ai_usage"
    ? {
        data: [
          {
            allowed: true,
            reason: "ok",
            reservation_id: "res",
            remaining_usd: 9,
            remaining_pages: null,
          },
        ],
        error: null,
      }
    : { data: true, error: null }) as unknown as UsageRpc;

/** Every base64 PDF a request body carries. */
const pdfData = (body: Anthropic.MessageCreateParamsNonStreaming) =>
  (body.messages[0].content as Anthropic.ContentBlockParam[]).flatMap((block) =>
    block.type === "document" && block.source.type === "base64" ? [block.source.data] : [],
  );

describe("slicing a PDF from one loaded document (A3)", () => {
  it("cuts the same bytes as a fresh load for every range, in any order", async () => {
    const bytes = corpusPdf();
    const prepared = await prepareFile(bytes, "bank.pdf");
    if (!prepared.ok) throw new Error(prepared.code);
    const ranges: [number, number][] = [
      [1, prepared.pages],
      [1, 1],
      [prepared.pages, prepared.pages],
      [1, prepared.pages],
    ];
    for (const [from, to] of ranges) {
      expect(sha(await extractPdfPages(bytes, from, to))).toBe(
        sha(await freshSlice(bytes, from, to)),
      );
    }
  });
});

describe("one segment request on a PDF chunk read again as two halves", () => {
  it("loads the PDF once, encodes each part once, and sends the bytes it sent before", async () => {
    const bytes = corpusPdf();
    const real = await prepareFile(bytes, "bank.pdf");
    if (!real.ok) throw new Error(real.code);
    expect(real.pages).toBeGreaterThanOrEqual(2);
    // One chunk of every page, so it can be halved by its pages.
    const prepared: PreparedFile = {
      ...real,
      chunks: [{ position: 0, pageFrom: 1, pageTo: real.pages, text: null }],
    };
    const sent: string[] = [];
    const create = vi.fn(async (body: Anthropic.MessageCreateParamsNonStreaming) => {
      sent.push(...pdfData(body));
      if (sent.length === 1) {
        return reply('{"questions": [', { stop: "max_tokens", input: 6_000, output: 16_000 });
      }
      return reply(JSON.stringify({ questions: [], answers: [] }));
    });
    const count = counters();
    const deps: SegmentChunkDeps = {
      env: ENV,
      client: () => ({ messages: { create } }) as unknown as MessagesClient,
      usageRpc: allowAll,
      takeParseCall: async () => "ok",
      // As `loadCheckedFile` does: the bytes prepared again (and hashed) for this request.
      loadFile: async () => {
        // A new array, as a download is: nothing loaded from `bytes` before is reused.
        const downloaded = bytes.slice();
        const again = await prepareFile(downloaded, "bank.pdf");
        if (!again.ok || again.sha256 !== real.sha256) return { ok: false, code: "changed" };
        return { ok: true, bytes: downloaded, prepared };
      },
      storeSegment: async () => "stored",
      sleep: async () => {},
      random: () => 0,
    };
    const result = await segmentChunk(deps, { ...REF, position: 0 });
    expect(result.ok).toBe(true);
    const loads = count.loads();
    const encodes = count.encodes();
    vi.restoreAllMocks();

    const halves = splitPages(1, real.pages);
    if (!halves) throw new Error("no halves");
    const expected = [
      await freshSlice(bytes, 1, real.pages),
      await freshSlice(bytes, ...halves[0]),
      await freshSlice(bytes, ...halves[1]),
    ].map((slice) => Buffer.from(slice).toString("base64"));
    expect(sent.toSorted()).toEqual(expected.toSorted());
    expect({ loads, encodes }).toEqual({ loads: 1, encodes: 3 });
  });
});

describe("one extract unit on a PDF", () => {
  function unit(bytes: Uint8Array, real: PreparedFile, answers: unknown[]) {
    const sent: string[] = [];
    const create = vi.fn(async (body: Anthropic.MessageCreateParamsNonStreaming) => {
      sent.push(...pdfData(body));
      return reply(JSON.stringify(answers.shift() ?? {}));
    });
    const segments = [
      readSegment(
        activitySegment,
        { position: 0, of: 1, pageFrom: 1, pageTo: real.pages },
        { type: "text", text: COURSE_ACTIVITY },
      ),
    ];
    const prepared: PreparedFile = {
      ...real,
      chunks: [{ position: 0, pageFrom: 1, pageTo: real.pages, text: null }],
    };
    const deps: ExtractUnitDeps = {
      env: ENV,
      client: () => ({ messages: { create } }) as unknown as MessagesClient,
      usageRpc: allowAll,
      takeExtractCall: async () => "ok",
      loadSegments: async () => ({ ok: true, segments, chunkIds: new Map([[0, "chunk-0"]]) }),
      loadFile: async () => {
        // A new array, as a download is: nothing loaded from `bytes` before is reused.
        const downloaded = bytes.slice();
        const again = await prepareFile(downloaded, "bank.pdf");
        if (!again.ok || again.sha256 !== real.sha256) return { ok: false, code: "changed" };
        return { ok: true, bytes: downloaded, prepared };
      },
      filePlace: async () => 0,
      stagedPlaces: async () => ({ count: 0, positions: new Set<number>() }),
      insertEntries: async () => "ok",
      sleep: async () => {},
      random: () => 0,
    };
    return { deps, sent, create };
  }

  it("loads the PDF once and encodes its pages once for every call of the unit", async () => {
    const bytes = corpusPdf();
    const real = await prepareFile(bytes, "bank.pdf");
    if (!real.ok) throw new Error(real.code);
    // The first answer leaves a draft out, so the unit calls again to repair it.
    const partial: Record<string, unknown> = { ...activityExtraction };
    delete partial.question_1;
    const { deps, sent, create } = unit(bytes, real, [partial, {}, {}, {}]);
    const count = counters();
    const result = await extractUnit(deps, { ...REF, unit: 1 });
    const loads = count.loads();
    const encodes = count.encodes();
    vi.restoreAllMocks();
    expect(result.ok).toBe(true);
    expect(create.mock.calls.length).toBeGreaterThan(1);
    const expected = Buffer.from(await freshSlice(bytes, 1, real.pages)).toString("base64");
    expect(sent).toEqual(Array.from({ length: create.mock.calls.length }, () => expected));
    expect({ loads, encodes }).toEqual({ loads: 1, encodes: 1 });
  });
});

describe("extract requests on one payload (A8)", () => {
  it("encode the pages once, however many requests are built from them", async () => {
    const bytes = await freshSlice(corpusPdf(), 1, 1);
    const payload = { type: "pdf" as const, bytes };
    const segments = [
      readSegment(
        activitySegment,
        { position: 0, of: 1, pageFrom: 1, pageTo: 1 },
        { type: "text", text: COURSE_ACTIVITY },
      ),
    ];
    const questions = mergeSegments(segments).questions.filter((q) => q.type !== null);
    const count = counters();
    const bodies = Array.from({ length: 10 }, () => extractRequest(questions, payload, "pdf"));
    expect(count.encodes()).toBe(1);
    const data = bodies.map((body) =>
      body.content.flatMap((block) =>
        block.type === "document" && block.source.type === "base64" ? [block.source.data] : [],
      ),
    );
    expect(new Set(data.flat())).toEqual(new Set([Buffer.from(bytes).toString("base64")]));
  });
});
