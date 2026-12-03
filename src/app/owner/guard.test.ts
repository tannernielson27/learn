import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * #687 (ADR 0021): every /owner surface checks for a platform owner on the server, itself. A
 * layout does not stop the page under it from rendering (the gallery learned this, src/proxy.ts),
 * so the layout's check is not enough: each page calls `requireOwner` before any read, and each
 * Server Function calls `requireRecentOwner` (or, for signing in again and reading a History,
 * `requireOwner`) first.
 *
 * Checked by reading the source, as src/app/author/guard.test.ts does: a page or action added
 * later without its check fails here rather than in review.
 */

const ROOT = path.resolve("src/app/owner");

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

const files = walk(ROOT).filter((file) => !/\.test\.tsx?$/.test(file));

/** The body of an exported async function, up to the next top-level `}`. */
function exportedFunctions(source: string): { name: string; body: string }[] {
  return [...source.matchAll(/export (?:default )?async function (\w+)\([^]*?\n}\n/g)].map(
    (match) => ({ name: match[1]!, body: match[0] }),
  );
}

/**
 * Actions that change nothing, so need no recent sign-in: signing the owner in again, and reading
 * a person's History (#688), which is reading the page.
 */
const READ_ONLY = new Set(["signInAgainAction", "personHistoryAction"]);

describe("the owner pages", () => {
  it("has a layout, pages and actions to check", () => {
    const names = files.map((file) => path.relative(ROOT, file).split(path.sep).join("/"));
    expect(names).toEqual(
      expect.arrayContaining([
        "layout.tsx",
        "people/page.tsx",
        "people/actions.ts",
        "sign-in-again/page.tsx",
        "sign-in-again/actions.ts",
      ]),
    );
  });

  it.each(files.filter((file) => /(page|layout)\.tsx$/.test(file)))(
    "%s calls requireOwner before anything else it awaits",
    (file) => {
      const source = readFileSync(file, "utf8");
      const [main] = exportedFunctions(source).filter((fn) => /^(Owner|[A-Z])/.test(fn.name));
      expect(main, "a default export").toBeDefined();
      const firstAwait = main!.body.match(/await ([\w.]+)\(/)?.[1];
      expect(firstAwait).toBe("requireOwner");
    },
  );

  it.each(files.filter((file) => /actions\.ts$/.test(file)))(
    "every Server Function in %s checks the owner first",
    (file) => {
      const source = readFileSync(file, "utf8");
      expect(source.startsWith('"use server";')).toBe(true);
      const actions = exportedFunctions(source);
      expect(actions.length).toBeGreaterThan(0);
      for (const action of actions) {
        const firstAwait = action.body.match(/await ([\w.]+)\(/)?.[1];
        expect(firstAwait, action.name).toBe(
          READ_ONLY.has(action.name) ? "requireOwner" : "requireRecentOwner",
        );
      }
    },
  );
});
