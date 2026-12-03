import { describe, expect, it } from "vitest";
import { FIXTURES, sampleCaseStudy } from "@/lib/ngn/fixtures";
import { validateCaseStudy, validateItem } from "@/lib/ngn/validate";
import { toCaseStudyRow, toItemRow } from "@/lib/supabase/itemRows";
import {
  ACCOUNT_EXPORT_FORMAT,
  accountExportFilename,
  gatherAccountExport,
  serializeAccountExport,
  type ExportProfile,
} from "./exportData";
import { fakeSupabase, type FakeSupabaseData, type Row } from "./testing/fakeSupabase";

const TEACHER = "00000000-0000-4000-8000-0000000000a1";
const OTHER_TEACHER = "00000000-0000-4000-8000-0000000000a2";
const STUDENT = "00000000-0000-4000-8000-0000000000b1";
const CLASSMATE = "00000000-0000-4000-8000-0000000000b2";
const ORG = "00000000-0000-4000-8000-0000000000c1";
const OTHER_ORG = "00000000-0000-4000-8000-0000000000c2";
const BANK = "00000000-0000-4000-8000-0000000000d1";
const OTHER_BANK = "00000000-0000-4000-8000-0000000000d2";
const ITEM = "00000000-0000-4000-8000-0000000000e1";
const DRAFT = "00000000-0000-4000-8000-0000000000e2";
const OTHER_ITEM = "00000000-0000-4000-8000-0000000000e3";
const STEP_ITEM = "00000000-0000-4000-8000-0000000000e4";
const CASE = "00000000-0000-4000-8000-0000000000f1";
const OTHER_CASE = "00000000-0000-4000-8000-0000000000f2";
const CLASS = "00000000-0000-4000-8000-000000000101";
const ENDED_SESSION = "00000000-0000-4000-8000-000000000201";
const RUNNING_SESSION = "00000000-0000-4000-8000-000000000202";
const CLOSED_ASSIGNMENT = "00000000-0000-4000-8000-000000000301";
const OPEN_ASSIGNMENT = "00000000-0000-4000-8000-000000000302";
const CLOSED_ATTEMPT = "00000000-0000-4000-8000-000000000401";
const OPEN_ATTEMPT = "00000000-0000-4000-8000-000000000402";
const CLASSMATE_ATTEMPT = "00000000-0000-4000-8000-000000000403";
const PRACTICE_BANK = "00000000-0000-4000-8000-000000000501";

const NOW = new Date("2026-12-03T17:30:00Z");

const mcItem = () => {
  const result = validateItem(FIXTURES.multiple_choice.canonical);
  if (!result.ok) throw new Error("fixture must be valid");
  return result.value;
};
const mcRow = () => toItemRow(mcItem());
const caseStudy = () => {
  const result = validateCaseStudy(sampleCaseStudy);
  if (!result.ok) throw new Error("sample case study must be valid");
  return result.value;
};

/** The multiple choice fixture's key and every rationale sentence, as they would be serialized. */
function keyAndRationaleNeedles(): RegExp[] {
  const row = mcRow();
  const rationale = row.rationale as {
    general: { value: string };
    perElement: Record<string, { value: string }>;
  };
  const literal = (text: string) => new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return [
    // "correctOptionId": "opt_a", however the file is indented.
    ...Object.entries(row.answer_key as Record<string, string>).map(
      ([field, value]) => new RegExp(`"${field}":\\s*"${value}"`),
    ),
    literal(rationale.general.value),
    ...Object.values(rationale.perElement).map((entry) => literal(entry.value)),
  ];
}

/** The fixture's key and rationale as a stored reveal: what the database holds after scoring. */
function storedReveal() {
  const row = mcRow();
  return { answerKey: row.answer_key, rationale: row.rationale, scoring: row.scoring };
}

function caseStudyRow(id: string, createdBy: string, title: string): Row {
  const stored = toCaseStudyRow(caseStudy());
  return {
    id,
    bank_id: BANK,
    org_id: ORG,
    created_by: createdBy,
    created_at: "2026-10-01T00:00:00Z",
    title,
    tags: stored.tags,
    status: "draft",
    ehr: stored.ehr,
    case_study_items: stored.items.map((item, index) => ({
      position: index + 1,
      item_id: index === 0 ? STEP_ITEM : `00000000-0000-4000-8000-00000000090${index}`,
      items: { ...item, id: index === 0 ? STEP_ITEM : null, status: "published", ai_drafted: [] },
    })),
  };
}

/** Everything in one workspace, as the database would hold it, with no RLS to narrow it. */
function world(): FakeSupabaseData {
  const row = mcRow();
  return {
    tables: {
      profiles: [
        { id: TEACHER, created_at: "2026-09-01T00:00:00Z", org_id: ORG, role: "instructor" },
        { id: STUDENT, created_at: "2026-09-02T00:00:00Z", org_id: null, role: "student" },
      ],
      orgs: [
        { id: ORG, name: "Northside Nursing" },
        { id: OTHER_ORG, name: "Elsewhere College" },
      ],
      item_banks: [
        {
          id: BANK,
          name: "Cardiac",
          folder_path: "Unit 3",
          created_at: "2026-09-03T00:00:00Z",
          created_by: TEACHER,
          org_id: ORG,
        },
        {
          id: OTHER_BANK,
          name: "SOMEONE-ELSES-QUIZ",
          folder_path: "",
          created_at: "2026-09-03T00:00:00Z",
          created_by: OTHER_TEACHER,
          org_id: ORG,
        },
      ],
      items: [
        {
          ...row,
          id: ITEM,
          bank_id: BANK,
          status: "published",
          created_by: TEACHER,
          created_at: "2026-09-04T00:00:00Z",
          updated_at: "2026-09-05T00:00:00Z",
        },
        {
          id: DRAFT,
          bank_id: BANK,
          type: "multiple_choice",
          cjmm_step: null,
          tags: [],
          version: 1,
          status: "draft",
          content: { stem: { kind: "markdown", value: "A half-written stem" } },
          answer_key: {},
          rationale: {},
          scoring: {},
          created_by: TEACHER,
          created_at: "2026-09-06T00:00:00Z",
          updated_at: "2026-09-06T00:00:00Z",
        },
        {
          ...row,
          content: { ...(row.content as object), id: "other" },
          tags: ["SOMEONE-ELSES-QUESTION"],
          id: OTHER_ITEM,
          bank_id: OTHER_BANK,
          status: "published",
          created_by: OTHER_TEACHER,
          created_at: "2026-09-04T00:00:00Z",
          updated_at: "2026-09-04T00:00:00Z",
        },
        {
          ...row,
          id: STEP_ITEM,
          bank_id: BANK,
          status: "published",
          created_by: TEACHER,
          created_at: "2026-09-04T00:00:00Z",
          updated_at: "2026-09-04T00:00:00Z",
        },
      ],
      case_studies: [
        caseStudyRow(CASE, TEACHER, "Heart failure, day two"),
        caseStudyRow(OTHER_CASE, OTHER_TEACHER, "SOMEONE-ELSES-CASE-STUDY"),
      ],
      // A running live session's answers, with the key the database scored them against.
      sessions: [{ id: RUNNING_SESSION, status: "running", org_id: ORG }],
      session_responses: [
        {
          session_id: RUNNING_SESSION,
          item_id: ITEM,
          response: { selectedOptionId: "opt_b" },
          reveal: storedReveal(),
          model: "zero_one",
        },
      ],
      // Readable by a student only while open, and only for their own classes (RLS).
      assignments: [
        {
          id: OPEN_ASSIGNMENT,
          class_id: CLASS,
          title: "Renal quiz",
          closes_at: "2026-12-05T00:00:00Z",
          item_set: [ITEM],
        },
      ],
      assignment_attempts: [
        {
          id: CLOSED_ATTEMPT,
          assignment_id: CLOSED_ASSIGNMENT,
          student_id: STUDENT,
          number: 1,
          started_at: "2026-11-01T10:00:00Z",
          submitted_at: "2026-11-01T10:20:00Z",
          auto_submitted: false,
          score: 1,
        },
        {
          id: OPEN_ATTEMPT,
          assignment_id: OPEN_ASSIGNMENT,
          student_id: STUDENT,
          number: 1,
          started_at: "2026-12-02T10:00:00Z",
          submitted_at: "2026-12-02T10:30:00Z",
          auto_submitted: false,
          score: 0,
        },
        {
          id: CLASSMATE_ATTEMPT,
          assignment_id: OPEN_ASSIGNMENT,
          student_id: CLASSMATE,
          number: 1,
          started_at: "2026-12-02T10:00:00Z",
          submitted_at: null,
          auto_submitted: false,
        },
      ],
      // The open assignment's submitted answer: the row holds its mark and the key it was
      // scored against, which the results page shows only after the close.
      attempt_responses: [
        {
          attempt_id: OPEN_ATTEMPT,
          item_id: ITEM,
          response: { selectedOptionId: "opt_b" },
          saved_at: "2026-12-02T10:29:00Z",
          points: 0,
          max_points: 1,
          model: "zero_one",
          breakdown: { opt_a: "missed" },
          reveal: storedReveal(),
        },
        {
          attempt_id: CLASSMATE_ATTEMPT,
          item_id: ITEM,
          response: { selectedOptionId: "CLASSMATE-ANSWER" },
          saved_at: "2026-12-02T10:10:00Z",
        },
      ],
    },
    rpcs: {
      my_classes: () => [
        {
          class_id: CLASS,
          class_name: "NUR 310",
          joined_at: "2026-09-10T00:00:00Z",
          time_zone: "America/Denver",
          workspace_name: "Northside Nursing",
          workspace_number: 1,
        },
      ],
      my_live_results: () => [
        {
          session_id: ENDED_SESSION,
          title: "Week 9 check",
          class_id: CLASS,
          class_name: "NUR 310",
          closed_at: "2026-11-20T15:00:00Z",
          question_count: 1,
          answered: 1,
          points: 1,
          possible: 1,
          marks: [{ position: 1, points: 1, max_points: 1 }],
        },
      ],
      my_live_result: (args) =>
        args?.target_session === ENDED_SESSION
          ? [
              {
                session_id: ENDED_SESSION,
                title: "Week 9 check",
                class_id: CLASS,
                class_name: "NUR 310",
                closed_at: "2026-11-20T15:00:00Z",
                patient_record: null,
                case_study_records: null,
                questions: [
                  {
                    position: 1,
                    item_id: OTHER_ITEM,
                    max_points: 1,
                    answer: {
                      response: { selectedOptionId: "opt_c" },
                      points: 1,
                      max_points: 1,
                      model: "zero_one",
                      breakdown: null,
                      groups: null,
                      reveal: { rationale: "REVEALED-LIVE-RATIONALE" },
                    },
                  },
                ],
              },
            ]
          : [],
      my_assignment_history: () => [
        {
          assignment_id: CLOSED_ASSIGNMENT,
          attempt_id: CLOSED_ATTEMPT,
          attempt_number: 1,
          class_id: CLASS,
          closes_at: "2026-11-02T00:00:00Z",
          max_attempts: 1,
          score: 1,
          max_score: 1,
          submitted_at: "2026-11-01T10:20:00Z",
          title: "Cardiac homework",
        },
      ],
      my_assignment_result: (args) =>
        args?.target_assignment === CLOSED_ASSIGNMENT
          ? [
              {
                assignment_id: CLOSED_ASSIGNMENT,
                attempt_id: CLOSED_ATTEMPT,
                attempt_number: 1,
                auto_submitted: false,
                closes_at: "2026-11-02T00:00:00Z",
                item_set: [OTHER_ITEM],
                marks: [
                  {
                    item_id: OTHER_ITEM,
                    response: { selectedOptionId: "opt_d" },
                    points: 1,
                    max_points: 1,
                    model: "zero_one",
                    breakdown: null,
                    groups: null,
                    reveal: { rationale: "REVEALED-ASSIGNMENT-RATIONALE" },
                  },
                ],
                max_attempts: 1,
                max_score: 1,
                patient_record: null,
                score: 1,
                started_at: "2026-11-01T10:00:00Z",
                submitted_at: "2026-11-01T10:20:00Z",
                title: "Cardiac homework",
              },
            ]
          : [],
      my_practice_banks: () => [
        {
          bank_id: PRACTICE_BANK,
          bank_name: "Pharmacology drills",
          item_count: 20,
          answered: 7,
          workspace_name: "Northside Nursing",
        },
      ],
      my_practice_step_marks: () => [{ cjmm_step: 3, points: 4, max_points: 6 }],
    },
  };
}

const teacher: ExportProfile = {
  userId: TEACHER,
  email: "teacher@example.test",
  role: "instructor",
  displayName: "Ms Rivera",
};
const student: ExportProfile = {
  userId: STUDENT,
  email: "student@example.test",
  role: "student",
  displayName: "Sam",
};

async function exportFor(profile: ExportProfile, data: FakeSupabaseData = world()) {
  const fake = fakeSupabase(data);
  const result = await gatherAccountExport(fake.client, profile, NOW);
  return { fake, result };
}

describe("accountExportFilename", () => {
  it("names the file by the day, in UTC", () => {
    expect(accountExportFilename(NOW)).toBe("learn-data-2026-12-03.json");
    expect(accountExportFilename(new Date("2027-01-09T23:59:59Z"))).toBe(
      "learn-data-2027-01-09.json",
    );
  });
});

describe("gatherAccountExport for a teacher", () => {
  it("holds the profile and the workspace with the teacher's role", async () => {
    const { result } = await exportFor(teacher);
    if (!result.ok) throw new Error("expected an export");
    expect(result.data).toMatchObject({
      format: ACCOUNT_EXPORT_FORMAT,
      exportedAt: NOW.toISOString(),
      account: {
        email: "teacher@example.test",
        name: "Ms Rivera",
        role: "Teacher",
        createdAt: "2026-09-01T00:00:00Z",
      },
      workspaces: [{ name: "Northside Nursing", role: "Teacher" }],
    });
  });

  it("holds the teacher's own quizzes, questions and case studies in the learn.v1 shape", async () => {
    const { result } = await exportFor(teacher);
    if (!result.ok || result.data.kind !== "teacher") throw new Error("expected a teacher export");
    const { quizzes, questions, caseStudies } = result.data;

    expect(quizzes).toEqual([
      {
        id: BANK,
        name: "Cardiac",
        folder: "Unit 3",
        createdAt: "2026-09-03T00:00:00Z",
        questionIds: [ITEM, DRAFT],
        caseStudyIds: [CASE],
      },
    ]);
    // A finished question is the per-item export's envelope, ready to import again.
    expect(questions).toEqual([
      {
        id: ITEM,
        quizId: BANK,
        status: "published",
        createdAt: "2026-09-04T00:00:00Z",
        updatedAt: "2026-09-05T00:00:00Z",
        learn: { format: "learn.v1", items: [mcItem()] },
      },
      {
        id: DRAFT,
        quizId: BANK,
        status: "draft",
        createdAt: "2026-09-06T00:00:00Z",
        updatedAt: "2026-09-06T00:00:00Z",
        learn: null,
        unfinished: {
          type: "multiple_choice",
          content: { stem: { kind: "markdown", value: "A half-written stem" } },
          answerKey: {},
          rationale: {},
          scoring: {},
        },
      },
    ]);
    expect(caseStudies).toHaveLength(1);
    expect(caseStudies[0]).toMatchObject({
      id: CASE,
      quizId: BANK,
      title: "Heart failure, day two",
      learn: { format: "learn.v1", caseStudy: { title: "Heart failure, day two" } },
    });
  });

  it("keeps an unfinished case study with why, and what is written so far", async () => {
    const data = world();
    const unfinished = caseStudyRow(CASE, TEACHER, "Half a case");
    const steps = unfinished.case_study_items as { position: number; items: unknown }[];
    unfinished.case_study_items = steps.map((step, index) =>
      index === 5 ? { ...step, items: null } : step,
    );
    data.tables = { ...data.tables, case_studies: [unfinished] };
    const { result } = await exportFor(teacher, data);
    if (!result.ok || result.data.kind !== "teacher") throw new Error("expected a teacher export");
    const [only] = result.data.caseStudies;
    expect(only).toMatchObject({ id: CASE, title: "Half a case", learn: null });
    expect(only?.unfinished?.blockers.length).toBeGreaterThan(0);
    expect(only?.unfinished?.steps).toHaveLength(6);
    expect(only?.unfinished?.steps[5]).toEqual({ position: 6, question: null });
    expect(only?.unfinished?.steps[0]).toMatchObject({
      position: 1,
      question: expect.objectContaining({ answerKey: expect.anything() }),
    });
  });

  it("lets an unexpected error through rather than call it a failed read", async () => {
    const fake = fakeSupabase(world());
    const broken = {
      from: () => {
        throw new Error("boom");
      },
    } as never;
    await expect(gatherAccountExport(broken, teacher, NOW)).rejects.toThrow("boom");
    expect(fake.tablesRead).toEqual([]);
  });

  it("holds nothing another teacher wrote", async () => {
    const { result } = await exportFor(teacher);
    const bytes = serializeAccountExport(result.ok ? result.data : null);
    for (const needle of [
      "SOMEONE-ELSES-QUIZ",
      "SOMEONE-ELSES-QUESTION",
      "SOMEONE-ELSES-CASE-STUDY",
      OTHER_ITEM,
      "Elsewhere College",
    ]) {
      expect(bytes).not.toContain(needle);
    }
  });

  it("reads only through the client it is given, and reads no student's answers", async () => {
    const { fake } = await exportFor(teacher);
    expect(fake.tablesRead).not.toContain("attempt_responses");
    expect(fake.tablesRead).not.toContain("session_responses");
    expect(fake.rpcsCalled).toEqual([]);
  });

  it("reads past the first page of a large workspace", async () => {
    const data = world();
    const many = Array.from({ length: 1_005 }, (_, index) => ({
      id: `10000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
      name: `Quiz ${index}`,
      folder_path: "",
      created_at: "2026-09-03T00:00:00Z",
      created_by: TEACHER,
      org_id: ORG,
    }));
    data.tables = { ...data.tables, item_banks: many };
    const { result } = await exportFor(teacher, data);
    if (!result.ok || result.data.kind !== "teacher") throw new Error("expected a teacher export");
    expect(result.data.quizzes).toHaveLength(1_005);
  });

  it("calls an admin an admin and names no workspace for a teacher without one", async () => {
    const data = world();
    data.tables = {
      ...data.tables,
      profiles: [{ id: TEACHER, created_at: "2026-09-01T00:00:00Z", org_id: null }],
    };
    const { result } = await exportFor({ ...teacher, role: "admin" }, data);
    if (!result.ok) throw new Error("expected an export");
    expect(result.data.account.role).toBe("Admin");
    expect(result.data.kind === "teacher" && result.data.workspaces).toEqual([]);
  });

  it.each(["items", "item_banks", "case_studies", "profiles", "orgs"])(
    "fails as a whole when %s cannot be read",
    async (table) => {
      const { result } = await exportFor(teacher, { ...world(), failing: [table] });
      expect(result).toEqual({ ok: false });
    },
  );
});

describe("gatherAccountExport for a student", () => {
  it("holds the profile, classes, results, own answers and practice", async () => {
    const { result } = await exportFor(student);
    if (!result.ok || result.data.kind !== "student") throw new Error("expected a student export");
    const data = result.data;
    expect(data.account).toEqual({
      email: "student@example.test",
      name: "Sam",
      role: "Student",
      createdAt: "2026-09-02T00:00:00Z",
    });
    expect(data.classes).toEqual([
      { name: "NUR 310", workspace: "Northside Nursing", joinedAt: "2026-09-10T00:00:00Z" },
    ]);
    expect(data.liveSessions).toEqual([
      {
        title: "Week 9 check",
        className: "NUR 310",
        endedAt: "2026-11-20T15:00:00Z",
        points: 1,
        possible: 1,
        questions: [
          {
            position: 1,
            questionId: OTHER_ITEM,
            maxPoints: 1,
            yourAnswer: { selectedOptionId: "opt_c" },
            points: 1,
            answerKeyAndRationale: { rationale: "REVEALED-LIVE-RATIONALE" },
          },
        ],
      },
    ]);
    expect(data.assignments).toEqual([
      {
        title: "Cardiac homework",
        className: "NUR 310",
        closesAt: "2026-11-02T00:00:00Z",
        resultsShown: true,
        attempts: [
          {
            number: 1,
            submittedAt: "2026-11-01T10:20:00Z",
            score: 1,
            maxScore: 1,
            answers: [
              {
                questionId: OTHER_ITEM,
                yourAnswer: { selectedOptionId: "opt_d" },
                points: 1,
                maxPoints: 1,
                answerKeyAndRationale: { rationale: "REVEALED-ASSIGNMENT-RATIONALE" },
              },
            ],
          },
        ],
      },
      {
        title: "Renal quiz",
        className: "NUR 310",
        closesAt: "2026-12-05T00:00:00Z",
        resultsShown: false,
        attempts: [
          {
            number: 1,
            startedAt: "2026-12-02T10:00:00Z",
            submittedAt: "2026-12-02T10:30:00Z",
            answers: [
              {
                questionId: ITEM,
                yourAnswer: { selectedOptionId: "opt_b" },
                savedAt: "2026-12-02T10:29:00Z",
              },
            ],
          },
        ],
      },
    ]);
    expect(data.practice).toEqual({
      quizzes: [
        {
          name: "Pharmacology drills",
          workspace: "Northside Nursing",
          questionCount: 20,
          answered: 7,
        },
      ],
      byClinicalJudgmentStep: [{ step: 3, points: 4, maxPoints: 6 }],
    });
  });

  it("never reads a table that holds an answer key or another person's work", async () => {
    const { fake } = await exportFor(student);
    for (const table of [
      "items",
      "case_studies",
      "session_responses",
      "sessions",
      "participants",
    ]) {
      expect(fake.tablesRead).not.toContain(table);
    }
  });

  it.each([
    "my_classes",
    "my_live_results",
    "my_live_result",
    "my_assignment_history",
    "my_assignment_result",
    "my_practice_banks",
    "my_practice_step_marks",
    "assignment_attempts",
    "attempt_responses",
    "assignments",
    "profiles",
  ])("fails as a whole when %s cannot be read", async (source) => {
    const { result } = await exportFor(student, { ...world(), failing: [source] });
    expect(result).toEqual({ ok: false });
  });

  it("leaves an assignment it cannot name unnamed rather than guessing", async () => {
    const data = world();
    data.tables = { ...data.tables, assignments: [] };
    const { result } = await exportFor(student, data);
    if (!result.ok || result.data.kind !== "student") throw new Error("expected a student export");
    expect(result.data.assignments[1]).toMatchObject({
      title: null,
      className: null,
      closesAt: null,
      resultsShown: false,
    });
  });

  it("keeps a live session whose answers cannot be read to its summary", async () => {
    const data = world();
    data.rpcs = { ...data.rpcs, my_live_result: () => [] };
    const { result } = await exportFor(student, data);
    if (!result.ok || result.data.kind !== "student") throw new Error("expected a student export");
    expect(result.data.liveSessions[0]).toMatchObject({ title: "Week 9 check", questions: [] });
  });

  it("keeps a closed assignment whose results are held back to its attempts only", async () => {
    const data = world();
    data.rpcs = { ...data.rpcs, my_assignment_result: () => [] };
    const { result } = await exportFor(student, data);
    if (!result.ok || result.data.kind !== "student") throw new Error("expected a student export");
    expect(result.data.assignments[0]).toEqual({
      title: "Cardiac homework",
      className: "NUR 310",
      closesAt: "2026-11-02T00:00:00Z",
      resultsShown: false,
      attempts: [{ number: 1, submittedAt: "2026-11-01T10:20:00Z", answers: [] }],
    });
  });
});

describe("an account with no role yet", () => {
  it("holds the profile alone", async () => {
    const { result, fake } = await exportFor({ ...student, role: null, displayName: null });
    if (!result.ok) throw new Error("expected an export");
    expect(result.data).toEqual({
      format: ACCOUNT_EXPORT_FORMAT,
      exportedAt: NOW.toISOString(),
      kind: "account",
      account: {
        email: "student@example.test",
        name: null,
        role: null,
        createdAt: "2026-09-02T00:00:00Z",
      },
    });
    expect(fake.rpcsCalled).toEqual([]);
  });
});

/**
 * The bytes: the file a student downloads, read as text, while a live session is still running and
 * an assignment is still open. The database holds the key and rationale of the question they
 * answered in both; the file must not.
 */
describe("the downloaded file, byte for byte", () => {
  const needles = keyAndRationaleNeedles();

  it("positive control: the teacher's file carries the key and every rationale sentence", async () => {
    const { result } = await exportFor(teacher);
    const bytes = serializeAccountExport(result.ok ? result.data : null);
    expect(needles.length).toBeGreaterThan(2);
    for (const needle of needles) expect(bytes).toMatch(needle);
  });

  it("a student's file before the reveal carries no key and no rationale", async () => {
    const { result } = await exportFor(student);
    if (!result.ok) throw new Error("expected an export");
    const bytes = serializeAccountExport(result.data);
    for (const needle of needles) expect(bytes).not.toMatch(needle);
    // Nor the open answer's mark, which says which option was right.
    expect(bytes).not.toMatch(/"opt_a":\s*"missed"/);
    // Their own answer is there, and what the results pages already show them is too.
    expect(bytes).toContain('"selectedOptionId": "opt_b"');
    expect(bytes).toContain("REVEALED-LIVE-RATIONALE");
    expect(bytes).toContain("REVEALED-ASSIGNMENT-RATIONALE");
  });

  it("a student's file carries no classmate's answer", async () => {
    const { result } = await exportFor(student);
    const bytes = serializeAccountExport(result.ok ? result.data : null);
    expect(bytes).not.toContain("CLASSMATE-ANSWER");
    expect(bytes).not.toContain(CLASSMATE_ATTEMPT);
    expect(bytes).not.toContain(CLASSMATE);
  });
});
