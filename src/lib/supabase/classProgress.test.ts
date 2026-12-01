import { describe, expect, it, vi } from "vitest";
import { buildClassProgress } from "@/lib/classes/progress";
import { studentProgress } from "@/lib/classes/studentProgress";
import {
  listClassSessions,
  NO_CATEGORY_KEY,
  readClassProgress,
  readClassProgressTrend,
} from "./classProgress";

type Reply = { data?: unknown; error?: { code?: string; message?: string } | null };
type Client = Parameters<typeof readClassProgress>[0];

const CLASS_ID = "00000000-0000-4000-8000-0000000000c1";
const STUDENT = "00000000-0000-4000-8000-0000000000d1";
const SESSION = "00000000-0000-4000-8000-0000000000e1";

const progressRow = (over: Record<string, unknown> = {}) => ({
  profile_id: STUDENT,
  display_name: "Mia Chen",
  email: "mia@example.test",
  membership: "member",
  activity_kind: "session",
  activity_id: SESSION,
  title: "Cardiac",
  occurred_at: "2026-10-13T15:00:00Z",
  activity_state: "ended",
  attended: true,
  status: null,
  attempts_used: null,
  attempt_number: null,
  points: "1.50",
  possible: 2,
  percent: "75.00",
  ...over,
});

/** `rpc(name).range(from, to)`, answering each function from its own list of pages. */
function fakeRpc(pages: Record<string, Reply[]>) {
  const ranges: [string, number, number][] = [];
  const rpc = vi.fn((name: string, args: unknown) => {
    expect(args).toEqual({ target_class: CLASS_ID });
    return {
      range: async (from: number, to: number) => {
        ranges.push([name, from, to]);
        return pages[name]?.shift() ?? { data: [], error: null };
      },
    };
  });
  return { client: { rpc } as unknown as Client, rpc, ranges };
}

describe("readClassProgress", () => {
  it("reads both functions as the teacher and maps their rows", async () => {
    const fake = fakeRpc({
      class_progress: [
        {
          data: [
            progressRow(),
            progressRow({
              display_name: "  ",
              membership: "removed",
              activity_kind: "assignment",
              status: "submitted",
              attempts_used: 2,
              attempt_number: 1,
              percent: null,
              points: null,
              possible: null,
            }),
          ],
          error: null,
        },
      ],
      class_progress_steps: [
        {
          data: [
            {
              profile_id: STUDENT,
              step: 2,
              answered: 3,
              points: 2,
              possible: 3,
              mean_percent: "66.67",
            },
          ],
          error: null,
        },
      ],
    });
    const read = await readClassProgress(fake.client, CLASS_ID);
    expect(read.rows[0]).toEqual({
      profileId: STUDENT,
      name: "Mia Chen",
      email: "mia@example.test",
      membership: "member",
      kind: "session",
      activityId: SESSION,
      title: "Cardiac",
      occurredAt: "2026-10-13T15:00:00Z",
      state: "ended",
      attended: true,
      status: null,
      attemptsUsed: null,
      attemptNumber: null,
      points: 1.5,
      possible: 2,
      percent: 75,
    });
    // A blank display name is the address, as on the roster.
    expect(read.rows[1]).toMatchObject({
      name: "mia@example.test",
      membership: "removed",
      kind: "assignment",
      status: "submitted",
      percent: null,
    });
    expect(read.steps).toEqual([{ profileId: STUDENT, step: 2, answered: 3, meanPercent: 66.67 }]);
  });

  it("drops a row it does not understand rather than guessing", async () => {
    const fake = fakeRpc({
      class_progress: [
        {
          data: [progressRow({ activity_kind: "practice" }), progressRow({ status: "graded" })],
          error: null,
        },
      ],
      class_progress_steps: [
        {
          data: [
            { profile_id: STUDENT, step: 9, answered: 1, points: 1, possible: 1, mean_percent: 1 },
          ],
          error: null,
        },
      ],
    });
    const read = await readClassProgress(fake.client, CLASS_ID);
    expect(read.rows).toHaveLength(1);
    expect(read.rows[0]?.status).toBeNull();
    expect(read.steps).toEqual([]);
  });

  it("reads a page at a time until one comes back short", async () => {
    const full = Array.from({ length: 1000 }, () => progressRow());
    const fake = fakeRpc({
      class_progress: [
        { data: full, error: null },
        { data: [progressRow()], error: null },
      ],
    });
    const read = await readClassProgress(fake.client, CLASS_ID);
    expect(read.rows).toHaveLength(1001);
    expect(fake.ranges.filter(([name]) => name === "class_progress")).toEqual([
      ["class_progress", 0, 999],
      ["class_progress", 1000, 1999],
    ]);
  });

  it("throws when a read fails, so a half-read class is never shown", async () => {
    const fake = fakeRpc({
      class_progress: [{ data: null, error: { message: "boom" } }],
    });
    await expect(readClassProgress(fake.client, CLASS_ID)).rejects.toThrow(
      "could not read class progress: boom",
    );
  });
});

const ASSIGNMENT = "00000000-0000-4000-8000-0000000000f1";

const trendRow = (over: Record<string, unknown> = {}) => ({
  activity_kind: "session",
  activity_id: SESSION,
  title: "Cardiac",
  occurred_at: "2026-10-13T15:00:00Z",
  group_kind: "step",
  group_key: "3",
  students: 4,
  answers: 9,
  percent: "62.50",
  ...over,
});

describe("readClassProgressTrend", () => {
  it("reads class_progress_trend as the teacher and maps each kind of row", async () => {
    const fake = fakeRpc({
      class_progress_trend: [
        {
          data: [
            trendRow(),
            trendRow({
              activity_kind: "assignment",
              activity_id: ASSIGNMENT,
              title: "Week 1",
              occurred_at: "2026-10-20T23:59:00Z",
              group_kind: "category",
              group_key: "Management of Care",
              students: 3,
              answers: 3,
              percent: 100,
            }),
            trendRow({ group_kind: "category", group_key: NO_CATEGORY_KEY, percent: null }),
            trendRow({
              activity_kind: "term",
              activity_id: null,
              title: null,
              occurred_at: null,
              group_kind: "category",
              group_key: "Physiological Adaptation",
              students: 5,
              answers: 20,
              percent: "48.25",
            }),
          ],
          error: null,
        },
      ],
    });
    const read = await readClassProgressTrend(fake.client, CLASS_ID);
    expect(fake.rpc).toHaveBeenCalledWith("class_progress_trend", { target_class: CLASS_ID });
    expect(read.rows).toEqual([
      {
        kind: "session",
        activityId: SESSION,
        title: "Cardiac",
        occurredAt: "2026-10-13T15:00:00Z",
        group: { kind: "step", step: 3 },
        students: 4,
        answers: 9,
        percent: 62.5,
      },
      {
        kind: "assignment",
        activityId: ASSIGNMENT,
        title: "Week 1",
        occurredAt: "2026-10-20T23:59:00Z",
        group: { kind: "category", category: "Management of Care" },
        students: 3,
        answers: 3,
        percent: 100,
      },
      {
        kind: "session",
        activityId: SESSION,
        title: "Cardiac",
        occurredAt: "2026-10-13T15:00:00Z",
        // 'No category' is a null category, never the code value or display text.
        group: { kind: "category", category: null },
        students: 4,
        answers: 9,
        percent: null,
      },
    ]);
    expect(read.term).toEqual([
      { category: "Physiological Adaptation", students: 5, answers: 20, percent: 48.25 },
    ]);
  });

  it("drops a row it does not understand rather than guessing", async () => {
    const fake = fakeRpc({
      class_progress_trend: [
        {
          data: [
            trendRow({ activity_kind: "practice" }),
            trendRow({ group_key: "7" }),
            trendRow({ group_key: "2.5" }),
            trendRow({ group_kind: "topic", group_key: "sepsis" }),
            trendRow({ group_kind: "category", group_key: "sepsis" }),
            // The 2026 test plan's name is not a stored tag (#618 leaves the rename out).
            trendRow({
              group_kind: "category",
              group_key: "Safety and Infection Prevention and Control",
            }),
            trendRow({ activity_id: null }),
            trendRow({ occurred_at: null }),
            // An all-term row is a category's only; a step has its bars already.
            trendRow({ activity_kind: "term", activity_id: null, occurred_at: null }),
            trendRow({ group_kind: "category", group_key: "Safety and Infection Control" }),
          ],
          error: null,
        },
      ],
    });
    const read = await readClassProgressTrend(fake.client, CLASS_ID);
    expect(read.rows.map((row) => row.group)).toEqual([
      { kind: "category", category: "Safety and Infection Control" },
    ]);
    expect(read.term).toEqual([]);
  });

  it("reads a page at a time, in the function's own order", async () => {
    const full = Array.from({ length: 1000 }, () => trendRow());
    const fake = fakeRpc({
      class_progress_trend: [
        { data: full, error: null },
        { data: [trendRow({ group_key: "4" })], error: null },
      ],
    });
    const read = await readClassProgressTrend(fake.client, CLASS_ID);
    expect(read.rows).toHaveLength(1001);
    expect(read.rows.at(-1)?.group).toEqual({ kind: "step", step: 4 });
    expect(fake.ranges).toEqual([
      ["class_progress_trend", 0, 999],
      ["class_progress_trend", 1000, 1999],
    ]);
  });

  it("throws when a read fails, so a half-read trend is never shown", async () => {
    const fake = fakeRpc({
      class_progress_trend: [{ data: null, error: { message: "boom" } }],
    });
    await expect(readClassProgressTrend(fake.client, CLASS_ID)).rejects.toThrow(
      "could not read class progress trend: boom",
    );
  });
});

describe("listClassSessions", () => {
  function fakeQuery(reply: Reply) {
    const calls: [string, unknown[]][] = [];
    const builder: Record<string, unknown> = {};
    for (const step of ["select", "eq", "order", "limit"]) {
      builder[step] = (...args: unknown[]) => {
        calls.push([step, args]);
        return builder;
      };
    }
    builder.then = (resolve: (value: Reply) => unknown) => resolve(reply);
    const from = vi.fn(() => builder);
    return { client: { from } as unknown as Client, from, calls };
  }

  it("lists the class's own live sessions, newest first, with how many joined", async () => {
    const fake = fakeQuery({
      data: [
        {
          id: SESSION,
          title: "Cardiac",
          status: "ended",
          opened_at: "2026-10-13T15:00:00Z",
          closed_at: "2026-10-13T15:50:00Z",
          participants: [{ id: "p1" }, { id: "p2" }],
        },
      ],
      error: null,
    });
    expect(await listClassSessions(fake.client, CLASS_ID)).toEqual([
      {
        id: SESSION,
        title: "Cardiac",
        status: "ended",
        openedAt: "2026-10-13T15:00:00Z",
        closedAt: "2026-10-13T15:50:00Z",
        participantCount: 2,
      },
    ]);
    expect(fake.from).toHaveBeenCalledWith("sessions");
    expect(fake.calls).toContainEqual(["eq", ["class_id", CLASS_ID]]);
    expect(fake.calls).toContainEqual(["order", ["opened_at", { ascending: false }]]);
    // Who joined is counted, never named: no profile link is read here.
    const selected = String(fake.calls.find(([step]) => step === "select")?.[1][0]);
    expect(selected).not.toContain("profile_id");
  });

  it("is null when the list cannot be read", async () => {
    expect(
      await listClassSessions(fakeQuery({ data: null, error: { message: "x" } }).client, CLASS_ID),
    ).toBeNull();
  });
});

describe("readClassProgress for one student", () => {
  const OTHER = "00000000-0000-4000-8000-0000000000d2";
  const SESSION_2 = "00000000-0000-4000-8000-0000000000e2";
  const ASSIGNMENT = "00000000-0000-4000-8000-0000000000f1";

  /**
   * The class as `class_progress` returns it: one row per student per activity (it cross-joins
   * the students with the activities), so a student who missed a session still has its row, with
   * `attended` false. STUDENT missed SESSION_2 and has not started ASSIGNMENT.
   */
  const classRows = [
    progressRow(),
    progressRow({
      activity_id: SESSION_2,
      title: "Renal",
      occurred_at: "2026-10-20T15:00:00Z",
      attended: false,
      points: null,
      possible: null,
      percent: null,
    }),
    progressRow({
      activity_kind: "assignment",
      activity_id: ASSIGNMENT,
      title: "Fluids",
      occurred_at: "2026-10-25T15:00:00Z",
      activity_state: "open",
      attended: false,
      status: "not_started",
      attempts_used: 0,
      points: null,
      possible: null,
      percent: null,
    }),
    ...[SESSION, SESSION_2].map((activity_id, index) =>
      progressRow({
        profile_id: OTHER,
        display_name: "Ava Diaz",
        email: "ava@example.test",
        activity_id,
        title: index === 0 ? "Cardiac" : "Renal",
        occurred_at: index === 0 ? "2026-10-13T15:00:00Z" : "2026-10-20T15:00:00Z",
        percent: "90.00",
      }),
    ),
    progressRow({
      profile_id: OTHER,
      display_name: "Ava Diaz",
      email: "ava@example.test",
      activity_kind: "assignment",
      activity_id: ASSIGNMENT,
      title: "Fluids",
      occurred_at: "2026-10-25T15:00:00Z",
      activity_state: "open",
      status: "submitted",
      attempts_used: 1,
      attempt_number: 1,
      points: null,
      possible: null,
      percent: null,
    }),
  ];
  const classSteps = [
    { profile_id: STUDENT, step: 2, answered: 3, points: 2, possible: 3, mean_percent: "66.67" },
    { profile_id: OTHER, step: 2, answered: 4, points: 4, possible: 4, mean_percent: "100" },
    { profile_id: OTHER, step: 5, answered: 1, points: 0, possible: 1, mean_percent: "0" },
  ];

  /** `rpc(name).eq(column, value)?.range(from, to)`, filtering the class's rows as PostgREST would. */
  function fakeFilteringRpc() {
    const served: Record<string, number> = {};
    const filters: [string, string, unknown][] = [];
    const tables: Record<string, Record<string, unknown>[]> = {
      class_progress: classRows,
      class_progress_steps: classSteps,
    };
    const rpc = vi.fn((name: string) => {
      const where: [string, unknown][] = [];
      const builder = {
        eq: (column: string, value: unknown) => {
          filters.push([name, column, value]);
          where.push([column, value]);
          return builder;
        },
        range: async (from: number, to: number) => {
          const rows = (tables[name] ?? []).filter((row) =>
            where.every(([column, value]) => row[column] === value),
          );
          const data = rows.slice(from, to + 1);
          served[name] = (served[name] ?? 0) + data.length;
          return { data, error: null };
        },
      };
      return builder;
    });
    return { client: { rpc } as unknown as Client, served, filters };
  }

  it("builds the same student page from that student's rows as from the whole class", async () => {
    const whole = fakeFilteringRpc();
    const before = studentProgress(
      buildClassProgress(await readClassProgress(whole.client, CLASS_ID)),
      STUDENT,
    );
    const one = fakeFilteringRpc();
    const after = studentProgress(
      buildClassProgress(await readClassProgress(one.client, CLASS_ID, STUDENT)),
      STUDENT,
    );
    expect(before).not.toBeNull();
    // Every activity is still on the timeline, the missed session and the unstarted assignment too.
    expect(after?.timeline.map((entry) => entry.activity.id)).toEqual([
      ASSIGNMENT,
      SESSION_2,
      SESSION,
    ]);
    expect(after).toEqual(before);
    // Only the one student's rows cross the wire: 3 of 6, and 1 of 3 steps.
    expect(whole.served).toEqual({ class_progress: 6, class_progress_steps: 3 });
    expect(one.served).toEqual({ class_progress: 3, class_progress_steps: 1 });
    expect(one.filters).toEqual([
      ["class_progress", "profile_id", STUDENT],
      ["class_progress_steps", "profile_id", STUDENT],
    ]);
    expect(whole.filters).toEqual([]);
  });

  it("is still not-found for someone with no rows in the class", async () => {
    const one = fakeFilteringRpc();
    const read = await readClassProgress(
      one.client,
      CLASS_ID,
      "00000000-0000-4000-8000-0000000000d9",
    );
    expect(
      studentProgress(buildClassProgress(read), "00000000-0000-4000-8000-0000000000d9"),
    ).toBeNull();
  });
});
