import type { SupabaseClient } from "@supabase/supabase-js";
import {
  assembleCaseStudy,
  CASE_STUDY_WITH_STEPS,
  type StoredCaseStudyRow,
} from "@/lib/authoring/caseStudies";
import {
  caseStudyEnvelope,
  itemsEnvelope,
  type CaseStudyEnvelope,
  type ItemsEnvelope,
} from "@/lib/authoring/transfer";
import { myClasses, type StudentClass } from "@/lib/supabase/classInvites";
import type { Database } from "@/lib/supabase/database.types";
import { readMyHistory, type HistoryAssignment } from "@/lib/supabase/history";
import { fromItemRow, type ItemRow } from "@/lib/supabase/itemRows";
import {
  readMyLiveResult,
  readMyLiveResults,
  type LiveResultSummary,
} from "@/lib/supabase/liveResults";
import { readMyPracticeBanks, readMyPracticeStepMarks } from "@/lib/supabase/practice";
import { readMyResult } from "@/lib/supabase/results";

/**
 * "Download your data" (#706): everything one account holds, gathered into one JSON file.
 *
 * The boundary is the client this is handed: the signed-in person's own, so RLS and the column
 * grants decide what can be read, and every read below also names the person (`created_by`,
 * `student_id`) or is a `my_*` function that answers only them. Never the service role.
 *
 * A teacher's file holds what they wrote, keys and all, in the learn.v1 shape the per-question and
 * per-case-study exports use. A student's file holds their own answers and scores, and an answer
 * key or rationale only where the database already hands it to them for a results page: an ended
 * live session and a closed assignment. It never reads `items`, `case_studies` or a response's
 * stored key, so nothing in it can say which answer was right before the reveal. Nothing in either
 * file belongs to another person: no classmate, no other teacher's question.
 *
 * #708 (delete your account) reuses `gatherAccountExport` to offer a copy before deleting.
 */

type Client = SupabaseClient<Database>;
type OrgRole = Database["public"]["Enums"]["org_role"];

export const ACCOUNT_EXPORT_FORMAT = "learn.account.v1";

/** One page of a large read; PostgREST answers at most 1,000 rows a request. */
const PAGE_SIZE = 1_000;
/** How many attempt ids go into one `in` filter, so the request line stays short. */
const IDS_PER_READ = 100;
/** How many per-result reads run at once. */
const READS_AT_ONCE = 5;

/** Who is downloading, as the route has verified them. */
export interface ExportProfile {
  userId: string;
  email: string;
  role: OrgRole | null;
  displayName: string | null;
}

export type ExportRoleLabel = "Teacher" | "Admin" | "Student";

export interface ExportAccount {
  email: string;
  name: string | null;
  /** In the interface's words (docs/glossary.md); null for an account with no role yet. */
  role: ExportRoleLabel | null;
  createdAt: string | null;
}

interface ExportBase {
  format: typeof ACCOUNT_EXPORT_FORMAT;
  exportedAt: string;
  account: ExportAccount;
}

export interface ExportWorkspace {
  name: string;
  role: ExportRoleLabel;
}

export interface ExportQuiz {
  id: string;
  name: string;
  folder: string;
  createdAt: string;
  /** The questions in it that this teacher wrote. */
  questionIds: string[];
  caseStudyIds: string[];
}

export interface ExportQuestion {
  id: string;
  quizId: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  /** A finished question, as the per-question export downloads it; null while unfinished. */
  learn: ItemsEnvelope | null;
  /** An unfinished question's stored parts, as written so far. */
  unfinished?: {
    type: string;
    content: unknown;
    answerKey: unknown;
    rationale: unknown;
    scoring: unknown;
  };
}

export interface ExportCaseStudy {
  id: string;
  quizId: string;
  title: string;
  status: string;
  createdAt: string;
  /** A case study whose six steps are finished, as the case study export downloads it. */
  learn: CaseStudyEnvelope | null;
  /** Why it is not finished yet, and what is written so far. */
  unfinished?: { blockers: string[]; record: unknown; steps: unknown[] };
}

export interface TeacherExport extends ExportBase {
  kind: "teacher";
  workspaces: ExportWorkspace[];
  quizzes: ExportQuiz[];
  questions: ExportQuestion[];
  caseStudies: ExportCaseStudy[];
}

export interface ExportClass {
  name: string;
  workspace: string | null;
  joinedAt: string;
}

export interface ExportLiveQuestion {
  position: number;
  questionId: string;
  maxPoints: number;
  yourAnswer: unknown;
  points: number | null;
  /** What the results page shows once the session has ended. */
  answerKeyAndRationale: unknown;
}

export interface ExportLiveSession {
  title: string;
  className: string | null;
  endedAt: string | null;
  points: number;
  possible: number;
  questions: ExportLiveQuestion[];
}

export interface ExportAnswer {
  questionId: string;
  yourAnswer: unknown;
  points?: number | null;
  maxPoints?: number | null;
  /** Only once results are shown, as the results page shows them. */
  answerKeyAndRationale?: unknown;
  savedAt?: string;
}

export interface ExportAttempt {
  number: number;
  startedAt?: string;
  submittedAt: string | null;
  score?: number | null;
  maxScore?: number | null;
  answers: ExportAnswer[];
}

export interface ExportAssignment {
  title: string | null;
  className: string | null;
  closesAt: string | null;
  /** True once the results page shows this assignment's results, keys included. */
  resultsShown: boolean;
  attempts: ExportAttempt[];
}

export interface StudentExport extends ExportBase {
  kind: "student";
  classes: ExportClass[];
  liveSessions: ExportLiveSession[];
  assignments: ExportAssignment[];
  practice: {
    quizzes: { name: string; workspace: string | null; questionCount: number; answered: number }[];
    byClinicalJudgmentStep: { step: number | null; points: number; maxPoints: number }[];
  };
}

/** An account nobody has given a role yet: its profile is all there is. */
export interface AccountOnlyExport extends ExportBase {
  kind: "account";
}

export type AccountExport = TeacherExport | StudentExport | AccountOnlyExport;

export type AccountExportResult = { ok: true; data: AccountExport } | { ok: false };

/** A read that did not answer: the whole export fails rather than download a partial file. */
class ExportReadFailed extends Error {
  constructor(source: string) {
    super(`the account export could not read ${source}`);
    this.name = "ExportReadFailed";
  }
}

function must<T>(value: T | null, source: string): T {
  if (value === null) throw new ExportReadFailed(source);
  return value;
}

/** `learn-data-2026-12-03.json`, by the UTC day. */
export function accountExportFilename(now: Date): string {
  return `learn-data-${now.toISOString().slice(0, 10)}.json`;
}

/** The file's bytes: indented, so a person can read it in any text editor. */
export function serializeAccountExport(data: AccountExport | null): string {
  return JSON.stringify(data, null, 2);
}

function roleLabel(role: OrgRole | null): ExportRoleLabel | null {
  if (role === "instructor") return "Teacher";
  if (role === "admin") return "Admin";
  if (role === "student") return "Student";
  return null;
}

/** Runs `read` over `values`, a few at a time, in order. */
async function inBatches<T, R>(values: readonly T[], read: (value: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  for (let start = 0; start < values.length; start += READS_AT_ONCE) {
    results.push(...(await Promise.all(values.slice(start, start + READS_AT_ONCE).map(read))));
  }
  return results;
}

type PageQuery = PromiseLike<{ data: unknown[] | null; error: unknown }>;

/** Every row a paged query answers, page after page, until a short page. */
async function readAll<T>(
  source: string,
  page: (from: number, to: number) => PageQuery,
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await page(from, from + PAGE_SIZE - 1);
    if (error || !data) throw new ExportReadFailed(source);
    rows.push(...(data as T[]));
    if (data.length < PAGE_SIZE) return rows;
  }
}

async function readProfile(client: Client, userId: string) {
  const { data, error } = await client
    .from("profiles")
    .select("created_at, org_id")
    .eq("id", userId)
    .maybeSingle();
  if (error) throw new ExportReadFailed("profiles");
  return { createdAt: data?.created_at ?? null, orgId: data?.org_id ?? null };
}

// ---- A teacher's file ----------------------------------------------------------------------

interface BankRow {
  id: string;
  name: string;
  folder_path: string;
  created_at: string;
}

type QuestionRow = ItemRow & {
  id: string;
  bank_id: string;
  status: string;
  created_at: string;
  updated_at: string;
};

type CaseStudyRow = StoredCaseStudyRow & {
  bank_id: string;
  status: string;
  created_at: string;
};

const ITEM_COLUMNS =
  "id, bank_id, type, cjmm_step, tags, version, status, content, answer_key, rationale, scoring, created_at, updated_at";
const CASE_STUDY_COLUMNS = `created_at, ${CASE_STUDY_WITH_STEPS}` as const;

async function readWorkspaces(
  client: Client,
  orgId: string | null,
  role: ExportRoleLabel,
): Promise<ExportWorkspace[]> {
  if (!orgId) return [];
  const { data, error } = await client.from("orgs").select("name").eq("id", orgId).maybeSingle();
  if (error) throw new ExportReadFailed("orgs");
  return data ? [{ name: data.name, role }] : [];
}

function toQuestion(row: QuestionRow): ExportQuestion {
  const base = {
    id: row.id,
    quizId: row.bank_id,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
  const stored = fromItemRow(row);
  if (stored.ok) return { ...base, learn: itemsEnvelope([stored.value]) };
  return {
    ...base,
    learn: null,
    unfinished: {
      type: row.type,
      content: row.content,
      answerKey: row.answer_key,
      rationale: row.rationale,
      scoring: row.scoring,
    },
  };
}

function toCaseStudy(row: CaseStudyRow): ExportCaseStudy {
  const base = {
    id: row.id,
    quizId: row.bank_id,
    title: row.title,
    status: row.status,
    createdAt: row.created_at,
  };
  const assembled = assembleCaseStudy(row, "preview");
  if (assembled.ok) return { ...base, learn: caseStudyEnvelope(assembled.caseStudy) };
  return {
    ...base,
    learn: null,
    unfinished: {
      blockers: assembled.blockers,
      record: row.ehr,
      steps: row.case_study_items.map((step) => ({
        position: step.position,
        question: step.items
          ? {
              type: step.items.type,
              content: step.items.content,
              answerKey: step.items.answer_key,
              rationale: step.items.rationale,
              scoring: step.items.scoring,
            }
          : null,
      })),
    },
  };
}

async function gatherTeacher(
  client: Client,
  profile: ExportProfile,
  base: ExportBase,
  orgId: string | null,
  role: ExportRoleLabel,
): Promise<TeacherExport> {
  const mine = profile.userId;
  const [workspaces, banks, items, caseStudies] = await Promise.all([
    readWorkspaces(client, orgId, role),
    readAll<BankRow>("item_banks", (from, to) =>
      client
        .from("item_banks")
        .select("id, name, folder_path, created_at")
        .eq("created_by", mine)
        .order("created_at")
        .order("id")
        .range(from, to),
    ),
    readAll<QuestionRow>("items", (from, to) =>
      client
        .from("items")
        .select(ITEM_COLUMNS)
        .eq("created_by", mine)
        .order("created_at")
        .order("id")
        .range(from, to),
    ),
    readAll<CaseStudyRow>("case_studies", (from, to) =>
      client
        .from("case_studies")
        .select(CASE_STUDY_COLUMNS)
        .eq("created_by", mine)
        .order("created_at")
        .order("id")
        .range(from, to),
    ),
  ]);

  // A case study's six questions travel inside it, not again on their own.
  const steps = new Set(caseStudies.flatMap((row) => row.case_study_items.map((s) => s.item_id)));
  const questions = items.filter((row) => !steps.has(row.id)).map(toQuestion);

  return {
    ...base,
    kind: "teacher",
    workspaces,
    quizzes: banks.map((bank) => ({
      id: bank.id,
      name: bank.name,
      folder: bank.folder_path,
      createdAt: bank.created_at,
      questionIds: questions.filter((q) => q.quizId === bank.id).map((q) => q.id),
      caseStudyIds: caseStudies.filter((c) => c.bank_id === bank.id).map((c) => c.id),
    })),
    questions,
    caseStudies: caseStudies.map(toCaseStudy),
  };
}

// ---- A student's file ----------------------------------------------------------------------

async function liveSession(client: Client, summary: LiveResultSummary): Promise<ExportLiveSession> {
  // `my_live_result` answers only for an ended session of the student's own: the same read, and
  // the same moment, as the results page that shows these keys.
  const read = await readMyLiveResult(client, summary.sessionId);
  if (read.kind === "failed") throw new ExportReadFailed("my_live_result");
  return {
    title: summary.title,
    className: summary.className,
    endedAt: summary.closedAt,
    points: summary.points,
    possible: summary.possible,
    questions:
      read.kind === "found"
        ? read.result.questions.map((question) => ({
            position: question.position,
            questionId: question.itemId,
            maxPoints: question.maxPoints,
            yourAnswer: question.answer?.response ?? null,
            points: question.answer?.points ?? null,
            answerKeyAndRationale: question.answer?.reveal ?? null,
          }))
        : [],
  };
}

async function closedAssignment(
  client: Client,
  assignment: HistoryAssignment,
  className: string | null,
): Promise<ExportAssignment> {
  // `my_assignment_result` answers only once the assignment has closed, as the results page.
  const read = await readMyResult(client, assignment.id);
  if (read.kind === "failed") throw new ExportReadFailed("my_assignment_result");
  const base = { title: assignment.title, className, closesAt: assignment.closesAt };
  if (read.kind === "withheld") {
    return {
      ...base,
      resultsShown: false,
      attempts: assignment.attempts.map((attempt) => ({
        number: attempt.number,
        submittedAt: attempt.submittedAt,
        answers: [],
      })),
    };
  }
  return {
    ...base,
    resultsShown: true,
    attempts: read.result.attempts.map((attempt) => ({
      number: attempt.number,
      submittedAt: attempt.submittedAt,
      score: attempt.score,
      maxScore: attempt.maxScore,
      answers: (attempt.marks ?? []).map((mark) => ({
        questionId: mark.itemId,
        yourAnswer: mark.response,
        points: mark.points,
        maxPoints: mark.maxPoints,
        answerKeyAndRationale: mark.reveal,
      })),
    })),
  };
}

interface AttemptRow {
  id: string;
  assignment_id: string;
  number: number;
  started_at: string;
  submitted_at: string | null;
}

interface SavedAnswerRow {
  attempt_id: string;
  item_id: string;
  response: unknown;
  saved_at: string;
}

/**
 * Assignments whose results are not shown: still open, or from a class the student has left. Only
 * the student's own attempts and the answers they saved, from the columns a student is granted
 * (`attempt_responses` grants no mark and no key), never a score.
 */
async function assignmentsWithoutResults(
  client: Client,
  userId: string,
  shown: ReadonlySet<string>,
  classNames: ReadonlyMap<string, string>,
): Promise<ExportAssignment[]> {
  const attempts = (
    await readAll<AttemptRow>("assignment_attempts", (from, to) =>
      client
        .from("assignment_attempts")
        .select("id, assignment_id, number, started_at, submitted_at")
        .eq("student_id", userId)
        .order("started_at")
        .range(from, to),
    )
  ).filter((attempt) => !shown.has(attempt.assignment_id));
  if (attempts.length === 0) return [];

  const ids = attempts.map((attempt) => attempt.id);
  const assignmentIds = [...new Set(attempts.map((attempt) => attempt.assignment_id))];
  const [saved, assignments] = await Promise.all([
    inBatches(chunk(ids, IDS_PER_READ), async (batch) => {
      const { data, error } = await client
        .from("attempt_responses")
        .select("attempt_id, item_id, response, saved_at")
        .in("attempt_id", batch);
      if (error || !data) throw new ExportReadFailed("attempt_responses");
      return data as SavedAnswerRow[];
    }),
    inBatches(chunk(assignmentIds, IDS_PER_READ), async (batch) => {
      // RLS answers only the open assignments of the student's own classes; no `item_set`.
      const { data, error } = await client
        .from("assignments")
        .select("id, class_id, title, closes_at")
        .in("id", batch);
      if (error || !data) throw new ExportReadFailed("assignments");
      return data;
    }),
  ]);
  const answers = saved.flat();
  const named = new Map(assignments.flat().map((row) => [row.id, row]));

  return assignmentIds.map((assignmentId) => {
    const assignment = named.get(assignmentId);
    return {
      title: assignment?.title ?? null,
      className: (assignment && classNames.get(assignment.class_id)) ?? null,
      closesAt: assignment?.closes_at ?? null,
      resultsShown: false,
      attempts: attempts
        .filter((attempt) => attempt.assignment_id === assignmentId)
        .map((attempt) => ({
          number: attempt.number,
          startedAt: attempt.started_at,
          submittedAt: attempt.submitted_at,
          answers: answers
            .filter((answer) => answer.attempt_id === attempt.id)
            .map((answer) => ({
              questionId: answer.item_id,
              yourAnswer: answer.response,
              savedAt: answer.saved_at,
            })),
        })),
    };
  });
}

function chunk<T>(values: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let start = 0; start < values.length; start += size) {
    chunks.push(values.slice(start, start + size));
  }
  return chunks;
}

function toClass(row: StudentClass): ExportClass {
  return { name: row.name, workspace: row.workspaceName, joinedAt: row.joinedAt };
}

async function gatherStudent(
  client: Client,
  profile: ExportProfile,
  base: ExportBase,
): Promise<StudentExport> {
  const [classes, live, history, banks, steps] = await Promise.all([
    myClasses(client),
    readMyLiveResults(client),
    readMyHistory(client),
    readMyPracticeBanks(client),
    readMyPracticeStepMarks(client),
  ]);
  const myClassList = must(classes, "my_classes");
  const classNames = new Map(myClassList.map((row) => [row.id, row.name]));
  const closed = must(history, "my_assignment_history");

  const [liveSessions, closedAssignments, others] = await Promise.all([
    inBatches(must(live, "my_live_results"), (summary) => liveSession(client, summary)),
    inBatches(closed, (assignment) =>
      closedAssignment(client, assignment, classNames.get(assignment.classId) ?? null),
    ),
    assignmentsWithoutResults(
      client,
      profile.userId,
      new Set(closed.map((assignment) => assignment.id)),
      classNames,
    ),
  ]);

  return {
    ...base,
    kind: "student",
    classes: myClassList.map(toClass),
    liveSessions,
    assignments: [...closedAssignments, ...others],
    practice: {
      quizzes: must(banks, "my_practice_banks").map((bank) => ({
        name: bank.name,
        workspace: bank.workspaceName,
        questionCount: bank.itemCount,
        answered: bank.answered,
      })),
      byClinicalJudgmentStep: must(steps, "my_practice_step_marks").map((mark) => ({
        step: mark.cjmmStep,
        points: mark.points,
        maxPoints: mark.maxPoints,
      })),
    },
  };
}

/**
 * Everything `profile` holds, read through `client` (theirs, never the service role). Fails as a
 * whole when any read does not answer, so a download is never quietly missing a part.
 */
export async function gatherAccountExport(
  client: Client,
  profile: ExportProfile,
  now: Date,
): Promise<AccountExportResult> {
  try {
    const { createdAt, orgId } = await readProfile(client, profile.userId);
    const role = roleLabel(profile.role);
    const base: ExportBase = {
      format: ACCOUNT_EXPORT_FORMAT,
      exportedAt: now.toISOString(),
      account: { email: profile.email, name: profile.displayName, role, createdAt },
    };
    if (role === "Teacher" || role === "Admin") {
      return { ok: true, data: await gatherTeacher(client, profile, base, orgId, role) };
    }
    if (role === "Student") {
      return { ok: true, data: await gatherStudent(client, profile, base) };
    }
    return { ok: true, data: { ...base, kind: "account" } };
  } catch (error) {
    if (error instanceof ExportReadFailed) {
      console.error("[account] the export could not be gathered", { reason: error.message });
      return { ok: false };
    }
    throw error;
  }
}
