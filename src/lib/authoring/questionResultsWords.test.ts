import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * #617: the interface says "Average", "Separation" and "Needs a look". What the figures are called
 * elsewhere appears in the teacher guide, once, and in no other screen's source.
 */
const SRC = path.resolve(import.meta.dirname, "..", "..");
const GUIDE = path.join(SRC, "app", "help", "instructor", "page.tsx");
const OUTSIDE_NAMES = /point-biserial|discrimination/i;

function sourcesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return sourcesUnder(full);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [full] : [];
  });
}

describe("the names the figures have elsewhere (#617)", () => {
  it("appear in the teacher guide once each", () => {
    const guide = readFileSync(GUIDE, "utf8");
    expect(guide.match(/point-biserial/gi)).toHaveLength(1);
    expect(guide.match(/discrimination/gi)).toHaveLength(1);
  });

  it("appear in no other screen", () => {
    const screens = [
      ...sourcesUnder(path.join(SRC, "app")),
      ...sourcesUnder(path.join(SRC, "components")),
      ...sourcesUnder(path.join(SRC, "lib", "authoring")),
    ].filter((file) => file !== GUIDE);
    expect(screens.length).toBeGreaterThan(50);
    const found = screens.filter((file) => OUTSIDE_NAMES.test(readFileSync(file, "utf8")));
    expect(found.map((file) => path.relative(SRC, file))).toEqual([]);
  });
});
