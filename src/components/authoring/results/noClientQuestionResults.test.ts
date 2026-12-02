// #617: how each question did, across every live session and assignment of a quiz, is for the
// quiz's own teacher. #616's functions already answer nobody else; this keeps the code that reads
// and shapes the results off everything a participant's phone or a student's browser loads,
// directly or through anything it imports, as `noClientProgress.test.ts` does for a class's
// progress. The response bytes are checked in e2e/questionResults.spec.ts.
import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SRC, reachable, shortest } from "../../testing/importGraph";

/** What reads or shapes a question's results. */
const GUARDED = [
  path.join(SRC, "lib", "authoring", "questionResults.ts"),
  path.join(SRC, "lib", "authoring", "questionResultsData.ts"),
  path.join(SRC, "lib", "supabase", "questionStatsReads.ts"),
  path.join(SRC, "lib", "ngn", "questionStats.ts"),
];
const GUARDED_DIR = path.join(SRC, "components", "authoring", "results");

function pagesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return pagesUnder(full);
    return /^(page|layout|route)\.tsx?$/.test(name) ? [full] : [];
  });
}

/** Every page a participant or a student opens, and the components a phone runs. */
const STUDENT_ENTRIES = [
  ...pagesUnder(path.join(SRC, "app", "learn")),
  ...pagesUnder(path.join(SRC, "app", "join")),
  ...pagesUnder(path.join(SRC, "app", "play")),
  ...pagesUnder(path.join(SRC, "app", "c")),
  path.join(SRC, "app", "join", "JoinScreen.tsx"),
  path.join(SRC, "components", "live", "StudentRoom.tsx"),
  path.join(SRC, "components", "live", "StudentPacedRoom.tsx"),
  path.join(SRC, "components", "live", "JoinForm.tsx"),
  path.join(SRC, "components", "question", "ItemPlayer.tsx"),
];

const offenders = (entry: string) =>
  [...reachable(entry).entries()]
    .filter(([file]) => GUARDED.includes(file) || file.startsWith(GUARDED_DIR + path.sep))
    .map(([, chain]) => shortest(chain));

describe("a question's results stay with its teacher", () => {
  it("found the student pages to check", () => {
    expect(STUDENT_ENTRIES.length).toBeGreaterThan(8);
  });

  it.each(STUDENT_ENTRIES.map((f) => [path.relative(SRC, f), f] as const))(
    "%s never reaches the question results code",
    (_name, entry) => {
      expect(reachable(entry).size).toBeGreaterThan(1);
      expect(offenders(entry)).toEqual([]);
    },
  );

  it("would catch it: the teacher's quiz page and question page do reach it", () => {
    const quizPage = path.join(SRC, "app", "author", "banks", "[bankId]", "page.tsx");
    const questionPage = path.join(SRC, "app", "author", "items", "[itemId]", "page.tsx");
    expect(offenders(quizPage).length).toBeGreaterThan(0);
    expect(offenders(questionPage).length).toBeGreaterThan(0);
  });
});
