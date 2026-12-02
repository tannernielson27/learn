// #622, #623 (ADR 0018 rules 5 and 6): Suggest a rationale and Write a variant live on the
// author's question page only. Their Server Actions are handed to the editor bound to one question
// by the page, never imported by a Client Component, so the drafting code (the prompt, the ledger, the Claude client) is in no
// browser bundle; and no student route, page, layout, handler or action reaches any of it, nor the
// "Drafted with AI" marks, a variant's marks and how its closeness is measured. This walks the real import graph, as `noClientAi.test.ts` does, and a
// planted file proves the walk would see a leak.
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { SRC, reachable, shortest } from "../../components/testing/importGraph";

const DRAFTING = [
  path.join(SRC, "lib", "aiDraft") + path.sep,
  path.join(SRC, "lib", "ai") + path.sep,
  path.join(SRC, "app", "author", "items", "[itemId]", "suggestRationale.ts"),
  path.join(SRC, "app", "author", "items", "[itemId]", "writeVariant.ts"),
];
/** Author-only: what the marks are and how a suggestion reads. Never needed by a student. */
const AUTHOR_ONLY = [
  ...DRAFTING,
  path.join(SRC, "lib", "authoring", "rationaleSuggestion.ts"),
  path.join(SRC, "components", "authoring", "RationaleSuggestions.tsx"),
  path.join(SRC, "lib", "authoring", "variant.ts"),
  path.join(SRC, "lib", "authoring", "confirmKey.ts"),
  path.join(SRC, "components", "authoring", "VariantPanel.tsx"),
  path.join(SRC, "app", "author", "items", "[itemId]", "confirmKey.ts"),
];

/** Every route a student (or a guest in a live session) opens. */
const STUDENT_ROUTE_DIRS = ["learn", "play", "join", "live", "c", "w", "b"].map((dir) =>
  path.join(SRC, "app", dir),
);

function sourcesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return sourcesUnder(full);
    if (!/\.(ts|tsx)$/.test(name) || /\.(test|spec)\.tsx?$/.test(name)) return [];
    return [full];
  });
}

const isClientModule = (file: string) =>
  /^\s*(\/\/[^\n]*\n\s*|\/\*[\s\S]*?\*\/\s*)*["']use client["']/.test(readFileSync(file, "utf8"));

const CLIENT_MODULES = sourcesUnder(SRC).filter(isClientModule);
const STUDENT_ENTRIES = STUDENT_ROUTE_DIRS.flatMap(sourcesUnder);

function leaks(entry: string, forbidden: readonly string[]): string[] {
  return [...reachable(entry).entries()]
    .filter(([file]) => forbidden.some((target) => file === target || file.startsWith(target)))
    .map(([, chain]) => shortest(chain));
}

describe("Suggest a rationale stays on the author's server", () => {
  const scratch = mkdtempSync(path.join(tmpdir(), "learn-ai-draft-"));
  afterAll(() => rmSync(scratch, { recursive: true, force: true }));

  it("finds the student routes and the Client Components to check", () => {
    expect(STUDENT_ENTRIES.length).toBeGreaterThan(10);
    expect(CLIENT_MODULES.length).toBeGreaterThan(10);
  });

  it.each(STUDENT_ENTRIES.map((file) => [path.relative(SRC, file), file] as const))(
    "student route %s reaches nothing of drafting or its marks",
    (_name, entry) => {
      expect(leaks(entry, AUTHOR_ONLY)).toEqual([]);
    },
  );

  it.each(CLIENT_MODULES.map((file) => [path.relative(SRC, file), file] as const))(
    "%s does not bundle the drafting code",
    (_name, entry) => {
      expect(leaks(entry, DRAFTING)).toEqual([]);
    },
  );

  it("would catch it: a Client Component that imports the action is flagged", () => {
    const planted = path.join(scratch, "Planted.tsx");
    writeFileSync(
      planted,
      `"use client";\nimport { suggestRationale } from "@/app/author/items/[itemId]/suggestRationale";\nexport const c = suggestRationale;\n`,
    );
    const found = leaks(planted, DRAFTING);
    expect(found.some((line) => line.includes(path.join("lib", "aiDraft", "suggest.ts")))).toBe(
      true,
    );
    expect(found.some((line) => line.includes(path.join("lib", "ai", "claude.ts")))).toBe(true);
  });

  it("would catch it: a Client Component that imports Write a variant is flagged", () => {
    const planted = path.join(scratch, "PlantedVariant.tsx");
    writeFileSync(
      planted,
      `"use client";\nimport { writeVariant } from "@/app/author/items/[itemId]/writeVariant";\nexport const c = writeVariant;\n`,
    );
    const found = leaks(planted, DRAFTING);
    expect(found.some((line) => line.includes(path.join("lib", "aiDraft", "variant.ts")))).toBe(
      true,
    );
    expect(found.some((line) => line.includes(path.join("lib", "ai", "claude.ts")))).toBe(true);
  });

  it("would catch it: a student page that imports a variant's marks is flagged", () => {
    const planted = path.join(scratch, "variant-page.tsx");
    writeFileSync(
      planted,
      `import { VARIANT_WORDS } from "@/lib/authoring/variant";\nexport default function P() { return VARIANT_WORDS.unconfirmed; }\n`,
    );
    expect(leaks(planted, AUTHOR_ONLY)).not.toEqual([]);
  });

  it("would catch it: a student page that imports the marks is flagged", () => {
    const planted = path.join(scratch, "page.tsx");
    writeFileSync(
      planted,
      `import { DRAFTED_GENERAL } from "@/lib/authoring/rationaleSuggestion";\nexport default function P() { return DRAFTED_GENERAL; }\n`,
    );
    expect(leaks(planted, AUTHOR_ONLY)).not.toEqual([]);
  });

  it("is reached from the author's pages only through a bound prop", () => {
    const action = path.join(SRC, "app", "author", "items", "[itemId]", "suggestRationale.ts");
    const importers = sourcesUnder(SRC).filter((file) =>
      /from\s+["'][^"']*suggestRationale["']/.test(readFileSync(file, "utf8")),
    );
    expect(importers.map((file) => path.relative(SRC, file)).sort()).toEqual([
      path.join("app", "author", "case-studies", "[caseStudyId]", "page.tsx"),
      path.join("app", "author", "items", "[itemId]", "page.tsx"),
    ]);
    expect(readFileSync(action, "utf8").startsWith('"use server";')).toBe(true);

    const variant = path.join(SRC, "app", "author", "items", "[itemId]", "writeVariant.ts");
    const variantImporters = sourcesUnder(SRC).filter((file) =>
      /from\s+["'](?:\.\/|[^"']*\/items\/\[itemId\]\/)writeVariant["']/.test(
        readFileSync(file, "utf8"),
      ),
    );
    expect(variantImporters.map((file) => path.relative(SRC, file))).toEqual([
      path.join("app", "author", "items", "[itemId]", "page.tsx"),
    ]);
    expect(readFileSync(variant, "utf8").startsWith('"use server";')).toBe(true);
  });
});
