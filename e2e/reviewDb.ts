import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// #628: a review row falls due 24 hours after the miss that put it on the list (ADR 0019), and no
// function or grant lets a test move it: `review_entries` is closed to every API role, the service
// role included. So a test that needs a question due today makes the miss first, through the same
// functions the app uses, then moves the row's due time back an hour with SQL in the local
// database container, as `scripts/seed-demo-sessions.mjs` reaches it. Local stack only: there is
// no way to point this at a hosted project.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function container(): string {
  const config = readFileSync(join(process.cwd(), "supabase", "config.toml"), "utf8");
  const projectId = config.match(/^project_id\s*=\s*"([^"]+)"/m)?.[1];
  if (!projectId) throw new Error("no project_id in supabase/config.toml");
  return `supabase_db_${projectId}`;
}

function sql(statement: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", container(), "psql", "-U", "supabase_admin", "-d", "postgres"].concat([
      "-v",
      "ON_ERROR_STOP=1",
      "-qAt",
      "-c",
      statement,
    ]),
    { encoding: "utf8" },
  ).trim();
}

/**
 * Makes every waiting review row of this student due now, as if each miss had been a day and an
 * hour ago: the gap it waits out and the time it entered are kept. Returns how many rows moved.
 */
export function makeReviewDueNow(studentId: string): number {
  if (!UUID.test(studentId)) throw new Error("not a student id");
  const moved = sql(
    `with moved as (update public.review_entries
        set due_at = now() - interval '1 hour',
            last_answered_at = least(last_answered_at, now() - interval '25 hours')
      where student_id = '${studentId}' and retired_at is null returning 1)
     select count(*) from moved;`,
  );
  return Number(moved);
}
