import type { SupabaseClient } from "@supabase/supabase-js";
import { cache } from "react";
import type { Database } from "@/lib/supabase/database.types";
import type { ItemRow } from "@/lib/supabase/itemRows";

type Client = SupabaseClient<Database>;

/**
 * The columns a question is judged and scored from: the whole item, key and rationale included.
 * Read on the server only; only counts, figures and words leave the modules that read them.
 */
export const ITEM_ROW_COLUMNS =
  "id, type, cjmm_step, tags, version, content, answer_key, rationale, scoring";

/** Every question of a quiz is read for its key; past this a quiz is read this far. */
export const QUIZ_ITEMS_LIMIT = 2000;

export type QuizItemRow = ItemRow & { id: string };

/**
 * One request's whole-quiz reads, by quiz id. React's `cache` keeps the map for the current server
 * request only; outside a render every call gets a fresh map, so nothing is shared, as before.
 */
const requestReads = cache((client: Client) => {
  void client; // the key: one map per request's client
  return new Map<string, Promise<QuizItemRow[]>>();
});

/** The same request's whole-quiz reads that have already returned their rows, by quiz id. */
const requestSettled = cache((client: Client) => {
  void client; // the key: one map per request's client
  return new Map<string, QuizItemRow[]>();
});

/**
 * Every question row in the quiz as it is now, archived ones and case study steps included, under
 * RLS. Read once per request: a second ask in the same render gets the same read.
 */
export function readQuizItemRows(client: Client, bankId: string): Promise<QuizItemRow[]> {
  const reads = requestReads(client);
  const started = reads.get(bankId);
  if (started) return started;
  const read = (async () => {
    const { data, error } = await client
      .from("items")
      .select(ITEM_ROW_COLUMNS)
      .eq("bank_id", bankId)
      .limit(QUIZ_ITEMS_LIMIT);
    if (error || !data) throw new Error("could not read the quiz's questions");
    requestSettled(client).set(bankId, data);
    return data;
  })();
  // Whoever started it awaits it; this only keeps a failure from going unobserved here.
  read.catch(() => undefined);
  reads.set(bankId, read);
  return read;
}

/**
 * The rows of a whole-quiz read this request has already finished, if any, so a reader of some of
 * its rows can take them from it instead of reading them again. Never starts a read and never
 * waits on one: a read still in flight, or one that failed, gives `undefined`, and the caller reads
 * the rows it needs itself, so it is never held up by the larger read.
 */
export function settledQuizItemRows(client: Client, bankId: string): QuizItemRow[] | undefined {
  return requestSettled(client).get(bankId);
}
