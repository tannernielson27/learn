import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PAGE_SIZE,
  RECENT_SESSION_LIMIT,
  listRecentSessions,
  readAllPages,
  readReportItems,
  readSessionReport,
} from "./sessionReport";

type Client = Parameters<typeof readSessionReport>[0];
type Reply = { data: unknown; error: { message: string } | null };
type Call = { table: string; method: string; args: unknown[] };

/**
 * A stand-in for the query builder: every call is recorded and returns the same chain, and
 * awaiting the chain answers with that table's reply. A `range(from, to)` slices an array reply,
 * which is how paging is exercised.
 */
function fakeClient(replies: Record<string, Reply>) {
  const calls: Call[] = [];
  const from = (table: string) => {
    let range: [number, number] | null = null;
    const reply = (): Reply => {
      const base = replies[table] ?? { data: null, error: { message: `no reply for ${table}` } };
      if (!range || !Array.isArray(base.data)) return base;
      return { ...base, data: base.data.slice(range[0], range[1] + 1) };
    };
    const chain: Record<string, unknown> = {};
    for (const method of [
      "select",
      "eq",
      "neq",
      "ilike",
      "is",
      "not",
      "in",
      "order",
      "limit",
      "range",
      "maybeSingle",
    ]) {
      chain[method] = (...args: unknown[]) => {
        calls.push({ table, method, args });
        if (method === "range") range = [args[0] as number, args[1] as number];
        return chain;
      };
    }
    chain.then = (resolve: (value: Reply) => unknown) => resolve(reply());
    return chain;
  };
  return { client: { from } as unknown as Client, calls };
}

const SESSION = "00000000-0000-4000-8000-0000000000a1";
const ITEM_A = "00000000-0000-4000-8000-00000000001a";
const ITEM_B = "00000000-0000-4000-8000-00000000001b";
const ITEM_GONE = "00000000-0000-4000-8000-00000000001c";

const sessionRow = {
  id: SESSION,
  title: "Cardiac week 3",
  status: "ended",
  opened_at: "2026-09-22T10:00:00Z",
  closed_at: "2026-09-22T10:40:00Z",
  item_set: [ITEM_A, ITEM_B, ITEM_GONE, 42],
};

const okReplies = (): Record<string, Reply> => ({
  sessions: { data: sessionRow, error: null },
  items: {
    data: [
      {
        id: ITEM_B,
        type: "bowtie",
        cjmm_step: 5,
        ref: "bowtie-act",
        stem: "Complete the diagram.",
      },
      {
        id: ITEM_A,
        type: "multiple_choice",
        cjmm_step: 1,
        ref: "mc-vitals",
        stem: "Which vital sign?",
      },
    ],
    error: null,
  },
  participants: {
    data: [{ id: "p-ava", display_name: "Ava", joined_at: "2026-09-22T10:01:00Z" }],
    error: null,
  },
  session_responses: {
    data: [{ participant_id: "p-ava", item_position: 1, points: "1.00", max_points: 1 }],
    error: null,
  },
});

describe("readSessionReport", () => {
  it("reads an ended session's long tables past the first page a few pages at a time", async () => {
    const replies = okReplies();
    const responses = Array.from({ length: 2_500 }, (_, index) => ({
      participant_id: "p-ava",
      item_position: index + 1,
      points: "1.00",
      max_points: 1,
    }));
    replies.session_responses = { data: responses, error: null };
    const fake = fakeClient(replies);
    const read = await readSessionReport(fake.client, SESSION);
    expect(read?.input?.responses.map((row) => row.itemPosition)).toEqual(
      responses.map((row) => row.item_position),
    );
    const froms = (table: string) =>
      fake.calls
        .filter((call) => call.table === table && call.method === "range")
        .map((call) => call.args[0]);
    // The first page alone, then the next four together: the third (short) one ends the read.
    expect(froms("session_responses")).toEqual([0, 1000, 2000, 3000, 4000]);
    // A short first page is one request, as before.
    expect(froms("participants")).toEqual([0]);
  });

  it("reads a session another org's author cannot see as not there", async () => {
    const fake = fakeClient({ sessions: { data: null, error: null } });
    expect(await readSessionReport(fake.client, SESSION)).toBeNull();
    // Nothing else is asked for once the session itself is not visible.
    expect(fake.calls.every((call) => call.table === "sessions")).toBe(true);
  });

  it.each(["lobby", "running", "paused"])(
    "reads nothing past the session row while the session is %s (perf-audit #17)",
    async (status) => {
      const fake = fakeClient({
        ...okReplies(),
        sessions: { data: { ...sessionRow, status, closed_at: null }, error: null },
      });
      const read = await readSessionReport(fake.client, SESSION);
      expect(read?.session).toMatchObject({ id: SESSION, status });
      expect(read?.input).toBeNull();
      expect(fake.calls.every((call) => call.table === "sessions")).toBe(true);
    },
  );

  it("builds the report input in session order from the rows it can see", async () => {
    const fake = fakeClient(okReplies());
    const read = await readSessionReport(fake.client, SESSION);
    expect(read?.session).toEqual({
      id: SESSION,
      title: "Cardiac week 3",
      status: "ended",
      openedAt: "2026-09-22T10:00:00Z",
      closedAt: "2026-09-22T10:40:00Z",
    });
    expect(read?.input?.items).toEqual([
      {
        position: 1,
        itemId: ITEM_A,
        ref: "mc-vitals",
        stem: "Which vital sign?",
        type: "multiple_choice",
        cjmmStep: 1,
      },
      {
        position: 2,
        itemId: ITEM_B,
        ref: "bowtie-act",
        stem: "Complete the diagram.",
        type: "bowtie",
        cjmmStep: 5,
      },
      // An item the author can no longer read keeps its place, named by its id.
      { position: 3, itemId: ITEM_GONE, ref: ITEM_GONE, stem: null, type: null, cjmmStep: null },
    ]);
    expect(read?.input?.participants).toEqual([
      { id: "p-ava", displayName: "Ava", joinedAt: "2026-09-22T10:01:00Z" },
    ]);
    expect(read?.input?.responses).toEqual([
      { participantId: "p-ava", itemPosition: 1, points: 1, maxPoints: 1 },
    ]);
  });

  it("selects display names and scores only: no profile, no answer, no answer key", async () => {
    const fake = fakeClient(okReplies());
    await readSessionReport(fake.client, SESSION);
    const selected = fake.calls
      .filter((call) => call.method === "select")
      .map((call) => `${call.table}: ${String(call.args[0])}`);
    expect(selected).toEqual(
      expect.arrayContaining([
        "items: id, type, cjmm_step, ref:content->>id, stem:content->stem->>value",
        "participants: id, display_name, joined_at",
        "session_responses: participant_id, item_position, points, max_points",
      ]),
    );
    expect(selected.join(" ")).not.toMatch(
      /profile_id|answer_key|rationale|response,|\bresponse\b/,
    );
  });

  it("scopes the participant and response reads to the one session", async () => {
    const fake = fakeClient(okReplies());
    await readSessionReport(fake.client, SESSION);
    const scoped = fake.calls.filter((call) => call.method === "eq").map((call) => call.table);
    expect(scoped).toEqual(
      expect.arrayContaining(["sessions", "participants", "session_responses"]),
    );
    expect(
      fake.calls.filter((call) => call.method === "eq").every((call) => call.args[1] === SESSION),
    ).toBe(true);
  });

  it("does not read items for a session with none", async () => {
    const replies = okReplies();
    const fake = fakeClient({
      ...replies,
      sessions: { data: { ...sessionRow, item_set: {} }, error: null },
    });
    const read = await readSessionReport(fake.client, SESSION);
    expect(read?.input?.items).toEqual([]);
    expect(fake.calls.some((call) => call.table === "items")).toBe(false);
  });

  it("puts each step of a case study the quiz played in place under it (#469)", async () => {
    const replies = okReplies();
    const fake = fakeClient({
      ...replies,
      sessions: {
        data: {
          ...sessionRow,
          case_study_records: [
            { case_study_id: "c-1", title: "Hip", first_position: 2, step_count: 2, record: null },
          ],
        },
        error: null,
      },
    });
    const read = await readSessionReport(fake.client, SESSION);
    expect(read?.input?.items.map((item) => item.caseStudy ?? null)).toEqual([
      null,
      { id: "c-1", title: "Hip", step: 1, stepCount: 2 },
      { id: "c-1", title: "Hip", step: 2, stepCount: 2 },
    ]);
    const selected = fake.calls.find(
      (call) => call.table === "sessions" && call.method === "select",
    );
    expect(selected?.args[0]).toBe(
      "id, title, status, opened_at, closed_at, host_id, item_set, case_study_records",
    );
  });

  it("reads a session from a database without the column yet as playing none", async () => {
    const replies = okReplies();
    let asked = 0;
    const base = fakeClient(replies);
    const client = {
      from: (table: string) => {
        if (table !== "sessions")
          return (base.client as unknown as { from: (t: string) => unknown }).from(table);
        asked += 1;
        const reply =
          asked === 1
            ? { data: null, error: { message: "column does not exist", code: "42703" } }
            : { data: sessionRow, error: null };
        const chain: Record<string, unknown> = {};
        for (const method of ["select", "eq", "maybeSingle"]) chain[method] = () => chain;
        chain.then = (resolve: (value: unknown) => unknown) => resolve(reply);
        return chain;
      },
    } as unknown as Client;
    const read = await readSessionReport(client, SESSION);
    expect(asked).toBe(2);
    expect(read?.input?.items).toHaveLength(3);
    expect(read?.input?.items.every((item) => item.caseStudy === undefined)).toBe(true);
  });

  it("gives an item with a step out of range no step", async () => {
    const replies = okReplies();
    const fake = fakeClient({
      ...replies,
      items: { data: [{ id: ITEM_A, type: "bowtie", cjmm_step: 9, ref: null }], error: null },
    });
    const read = await readSessionReport(fake.client, SESSION);
    expect(read?.input?.items[0]).toMatchObject({ ref: ITEM_A, cjmmStep: null });
  });

  it("throws rather than show half a report when a read fails", async () => {
    await expect(
      readSessionReport(
        fakeClient({ sessions: { data: null, error: { message: "boom" } } }).client,
        SESSION,
      ),
    ).rejects.toThrow(/session/);
    for (const table of ["items", "participants", "session_responses"]) {
      const fake = fakeClient({ ...okReplies(), [table]: { data: null, error: { message: "x" } } });
      await expect(readSessionReport(fake.client, SESSION)).rejects.toThrow(/could not read/);
    }
  });
});

describe("readAllPages", () => {
  it("keeps reading until a page comes back short", async () => {
    const rows = Array.from({ length: PAGE_SIZE * 2 + 5 }, (_, index) => index);
    const asked: [number, number][] = [];
    const read = await readAllPages<number>(async (from, to) => {
      asked.push([from, to]);
      return { data: rows.slice(from, to + 1), error: null };
    }, "rows");
    expect(read).toEqual(rows);
    expect(asked).toEqual([
      [0, PAGE_SIZE - 1],
      [PAGE_SIZE, PAGE_SIZE * 2 - 1],
      [PAGE_SIZE * 2, PAGE_SIZE * 3 - 1],
    ]);
  });

  it("reads an exact multiple of the page size with one empty page at the end", async () => {
    const rows = Array.from({ length: PAGE_SIZE }, (_, index) => index);
    const read = await readAllPages<number>(
      async (from, to) => ({ data: rows.slice(from, to + 1), error: null }),
      "rows",
    );
    expect(read).toHaveLength(PAGE_SIZE);
  });

  describe("with a concurrency", () => {
    const LATENCY = 10;

    /** Pages of `rows`, each answered after LATENCY ms, recording how deep the reads go. */
    function fakePages(rows: readonly number[], fail: Record<number, string> = {}) {
      const asked: number[] = [];
      let inFlight = 0;
      let mostInFlight = 0;
      const page = (from: number, to: number) => {
        asked.push(from);
        inFlight += 1;
        mostInFlight = Math.max(mostInFlight, inFlight);
        return new Promise<{ data: number[] | null; error: { message: string } | null }>(
          (resolve) =>
            setTimeout(() => {
              inFlight -= 1;
              const message = fail[from];
              resolve(
                message === undefined
                  ? { data: rows.slice(from, to + 1), error: null }
                  : { data: null, error: { message } },
              );
            }, LATENCY),
        );
      };
      return { page, asked, most: () => mostInFlight };
    }

    async function timed<T>(read: Promise<T>): Promise<{ value: T; depth: number }> {
      const start = Date.now();
      const settled = read.then(
        (value) => ({ value, error: null }),
        (error: unknown) => ({ value: null as T, error }),
      );
      await vi.runAllTimersAsync();
      const { value, error } = await settled;
      if (error) throw error;
      return { value, depth: (Date.now() - start) / LATENCY };
    }

    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    const range = (n: number) => Array.from({ length: n }, (_, index) => index);

    it.each([
      // rows, round trips in sequence, round trips at 4 at a time
      [500, 1, 1],
      [2_500, 3, 2],
      [3_000, 4, 2],
      [9_500, 10, 4],
    ])("reads %i rows in the same order, %i round trips deep -> %i", async (n, seq, par) => {
      const rows = range(n);
      const one = fakePages(rows);
      const before = await timed(readAllPages(one.page, "rows"));
      const four = fakePages(rows);
      const after = await timed(readAllPages(four.page, "rows", { concurrency: 4 }));
      expect(before.value).toEqual(rows);
      expect(after.value).toEqual(rows);
      expect(before.depth).toBe(seq);
      expect(after.depth).toBe(par);
      expect(one.most()).toBe(1);
      expect(four.most()).toBeLessThanOrEqual(4);
    });

    it("reads an exact multiple of the page size once, stopping at the empty page", async () => {
      const rows = range(PAGE_SIZE * 2);
      const one = fakePages(rows);
      const before = await timed(readAllPages(one.page, "rows"));
      const four = fakePages(rows);
      const after = await timed(readAllPages(four.page, "rows", { concurrency: 4 }));
      expect(after.value).toEqual(rows);
      expect(before.depth).toBe(3);
      expect(after.depth).toBe(2);
      // The first page goes alone, so a short read is still one request.
      expect(four.asked[0]).toBe(0);
      expect(four.asked).toHaveLength(5);
    });

    it("still throws when a page before the end fails", async () => {
      const four = fakePages(range(3_000), { [PAGE_SIZE * 2]: "page three" });
      await expect(timed(readAllPages(four.page, "rows", { concurrency: 4 }))).rejects.toThrow(
        "could not read rows: page three",
      );
    });

    it("throws a rejected page as it is", async () => {
      const boom = new Error("network");
      const read = readAllPages<number>(
        (from) =>
          from === PAGE_SIZE
            ? Promise.reject(boom)
            : Promise.resolve({ data: range(PAGE_SIZE), error: null }),
        "rows",
        { concurrency: 4 },
      );
      await expect(read).rejects.toBe(boom);
    });

    it("ignores a page past the short one, as the sequential read never asks for it", async () => {
      const rows = range(1_500);
      const four = fakePages(rows, { [PAGE_SIZE * 3]: "never asked in sequence" });
      const after = await timed(readAllPages(four.page, "rows", { concurrency: 4 }));
      expect(after.value).toEqual(rows);
    });
  });
});

describe("listRecentSessions", () => {
  it("lists newest first, a limited number, with the roster size", async () => {
    const fake = fakeClient({
      sessions: {
        data: [
          { ...sessionRow, participants: Array.from({ length: 24 }, (_, i) => ({ id: `p${i}` })) },
          { ...sessionRow, id: "s2", status: "running", closed_at: null, participants: [] },
        ],
        error: null,
      },
    });
    expect(await listRecentSessions(fake.client)).toEqual([
      {
        id: SESSION,
        title: "Cardiac week 3",
        status: "ended",
        openedAt: "2026-09-22T10:00:00Z",
        closedAt: "2026-09-22T10:40:00Z",
        participantCount: 24,
      },
      {
        id: "s2",
        title: "Cardiac week 3",
        status: "running",
        openedAt: "2026-09-22T10:00:00Z",
        closedAt: null,
        participantCount: 0,
      },
    ]);
    expect(fake.calls).toEqual(
      expect.arrayContaining([
        { table: "sessions", method: "order", args: ["opened_at", { ascending: false }] },
        { table: "sessions", method: "limit", args: [RECENT_SESSION_LIMIT] },
      ]),
    );
  });

  it("answers null when the list cannot be read", async () => {
    const fake = fakeClient({ sessions: { data: null, error: { message: "down" } } });
    expect(await listRecentSessions(fake.client)).toBeNull();
  });

  it("narrows by title, status and host when asked (#565)", async () => {
    const fake = fakeClient({ sessions: { data: [], error: null } });
    await listRecentSessions(fake.client, {
      q: "50%",
      status: "ended",
      hostId: "host-1",
      limit: 101,
    });
    expect(fake.calls).toEqual(
      expect.arrayContaining([
        { table: "sessions", method: "ilike", args: ["title", "%50\\%%"] },
        { table: "sessions", method: "eq", args: ["status", "ended"] },
        { table: "sessions", method: "eq", args: ["host_id", "host-1"] },
        { table: "sessions", method: "order", args: ["id", { ascending: false }] },
        { table: "sessions", method: "limit", args: [101] },
      ]),
    );
  });

  it("asks for every session still open as anything but ended", async () => {
    const fake = fakeClient({ sessions: { data: [], error: null } });
    await listRecentSessions(fake.client, { status: "open" });
    expect(fake.calls).toContainEqual({
      table: "sessions",
      method: "neq",
      args: ["status", "ended"],
    });
    expect(fake.calls.some((call) => call.method === "ilike")).toBe(false);
  });
});

describe("readReportItems", () => {
  it("lists a set's items in the set's order, keeping one it can no longer read", async () => {
    const fake = fakeClient(okReplies());
    expect(await readReportItems(fake.client, [ITEM_B, ITEM_GONE])).toEqual([
      {
        position: 1,
        itemId: ITEM_B,
        ref: "bowtie-act",
        stem: "Complete the diagram.",
        type: "bowtie",
        cjmmStep: 5,
      },
      { position: 2, itemId: ITEM_GONE, ref: ITEM_GONE, stem: null, type: null, cjmmStep: null },
    ]);
  });

  it("reads nothing for an empty set", async () => {
    const fake = fakeClient({});
    expect(await readReportItems(fake.client, [])).toEqual([]);
    expect(fake.calls).toEqual([]);
  });
});
