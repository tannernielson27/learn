// The AI import review lists every staged question with its preview. Which are whole is worked
// out on the server (`aiImportPreview.ts`), so the review's bundle parses nothing: zod is about
// 85 kB gzip, and one value import of a schema module puts all of it on the page.
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SRC, packagesIn, reachable, shortest } from "../testing/importGraph";

const zodChains = (entry: string) =>
  packagesIn(reachable(entry))
    .filter(({ specifier }) => specifier === "zod" || specifier.startsWith("zod/"))
    .map(({ chain }) => shortest(chain));

describe("the AI import review ships no zod", () => {
  it("AiImportReview never reaches zod", () => {
    const entry = path.join(SRC, "components", "authoring", "AiImportReview.tsx");
    expect(reachable(entry).size).toBeGreaterThan(1);
    expect(zodChains(entry)).toEqual([]);
  });

  it("would catch it: the server's preview does reach zod", () => {
    const preview = path.join(SRC, "lib", "authoring", "aiImportPreview.ts");
    expect(zodChains(preview).length).toBeGreaterThan(0);
  });
});
