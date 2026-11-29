import type { SupabaseClient } from "@supabase/supabase-js";
import type { Distribution } from "@/lib/live/results";
import { buildQuestionStats, type QuestionStats } from "@/lib/ngn/questionStats";
import type { Item } from "@/lib/ngn/schemas";
import type { Database } from "@/lib/supabase/database.types";
import { fromItemRow } from "@/lib/supabase/itemRows";
import {
  questionStatsInput,
  readQuizQuestionMarks,
  type QuestionAnswerRow,
} from "@/lib/supabase/questionStatsReads";
import { needsALook, rowResult, type RowResult } from "./questionResults";

type Client = SupabaseClient<Database>;

/**
 * The reads behind a question's results (#617), on the quiz page and the question page. Both run
 * as the signed-in teacher through #616's functions, which answer only an author of the quiz's own
 * workspace; anyone else reads a quiz nobody has answered. Server-only: the questions are read
 * whole, keys included, because #615 needs them to tell a current-key answer from an earlier one,
 * and only the words (`RowResult`) or the figures and the counted choices leave this module.
 *
 * A failed read is a result to say ("could not be loaded"), never a thrown error: these stream in
 * under a Suspense boundary, and a throw there would take the whole page to its error screen.
 */

/** Every question of a quiz is read for its key; past this a quiz is read this far. */
export const QUIZ_ITEMS_LIMIT = 2000;

const QUIZ_ITEM_COLUMNS =
  "id, type, cjmm_step, tags, version, content, answer_key, rationale, scoring";

/**
 * Every question in the quiz as it is now, archived ones and case study steps included (the marks
 * read counts them all). A row that does not validate is left out: it cannot be scored, so no mark
 * can be said to be on its current key. Each takes its row id, which the marks carry.
 */
async function readQuizItems(client: Client, bankId: string): Promise<Item[]> {
  const { data, error } = await client
    .from("items")
    .select(QUIZ_ITEM_COLUMNS)
    .eq("bank_id", bankId)
    .limit(QUIZ_ITEMS_LIMIT);
  if (error || !data) throw new Error("could not read the quiz's questions");
  return data.flatMap((row) => {
    const read = fromItemRow(row);
    return read.ok ? [{ ...read.value, id: row.id }] : [];
  });
}

export type QuizResults =
  | {
      ok: true;
      /** Per question id, what its row says. A question with no row here has no answers. */
      rows: Record<string, RowResult>;
      /** The ids of the questions that raise a flag. */
      needsALook: string[];
    }
  | { ok: false };

/**
 * How every question in the quiz did, for the quiz page: one call, which reads the quiz's
 * questions beside its marks (#616 pages the marks itself). No answer content is read, so the
 * flag a wrong answer raises is not known here; the question page reads it.
 */
export async function readQuizResults(client: Client, bankId: string): Promise<QuizResults> {
  try {
    const [items, marks] = await Promise.all([
      readQuizItems(client, bankId),
      readQuizQuestionMarks(client, bankId),
    ]);
    const stats = buildQuestionStats(questionStatsInput({ items, marks }));
    const rows: Record<string, RowResult> = {};
    for (const entry of stats) rows[entry.itemId] = rowResult(entry);
    return {
      ok: true,
      rows,
      needsALook: stats.filter((entry) => needsALook(entry)).map((entry) => entry.itemId),
    };
  } catch {
    return { ok: false };
  }
}

export type QuestionResults =
  | {
      kind: "read";
      stats: QuestionStats;
      /** How the counted answers fell, the key marked; null if the answers were not counted. */
      distribution: Distribution | null;
      /** The answers the distribution counts: the newest of them, up to the read's cap. */
      choicesCounted: number;
    }
  /** The saved question does not validate, so nothing can be said to be on its key. */
  | { kind: "incomplete" }
  | { kind: "failed" };

/**
 * One question's results, for the question page: its quiz's questions and marks (for the
 * rest-of-quiz figure) beside the answers the page already asked for, so `question_answers` is
 * called once and before the question row is back.
 */
export async function readQuestionResults(
  client: Client,
  input: { bankId: string; itemId: string; answers: Promise<QuestionAnswerRow[]> },
): Promise<QuestionResults> {
  try {
    const [items, marks, answers] = await Promise.all([
      readQuizItems(client, input.bankId),
      readQuizQuestionMarks(client, input.bankId),
      input.answers,
    ]);
    if (!items.some((item) => item.id === input.itemId)) return { kind: "incomplete" };
    const stats = buildQuestionStats(
      questionStatsInput({ items, marks, answers: { [input.itemId]: answers } }),
    ).find((entry) => entry.itemId === input.itemId);
    if (!stats) return { kind: "incomplete" };
    const counted = stats.choices.state === "counted" ? stats.choices : null;
    return {
      kind: "read",
      stats,
      distribution: counted?.distribution ?? null,
      choicesCounted: counted?.answers ?? 0,
    };
  } catch {
    return { kind: "failed" };
  }
}
