import { describe, expect, it } from "vitest";
import { FIXTURES } from "@/lib/ngn/fixtures";
import { ITEM_TYPES } from "@/lib/ngn/labels";
import type { Item } from "@/lib/ngn/schemas";
import {
  VARIANT_ERRORS,
  VARIANT_TYPES,
  VERY_CLOSE_SHARE,
  isVariantType,
  isVeryClose,
  stemOverlap,
  variantDraftedPaths,
} from "./variant";

describe("the types a variant can be written for (ADR 0018 decision 11)", () => {
  it("are the selection and drop-down types, and nothing else", () => {
    expect([...VARIANT_TYPES].sort()).toEqual(
      [
        "dropdown_cloze",
        "dropdown_rationale",
        "dropdown_table",
        "matrix_multiple_choice",
        "matrix_multiple_response",
        "multiple_choice",
        "multiple_response",
      ].sort(),
    );
    for (const type of ITEM_TYPES) {
      expect(isVariantType(type)).toBe((VARIANT_TYPES as readonly string[]).includes(type));
    }
    for (const type of ["highlight_text", "dragdrop_cloze", "ordered_response", "bowtie", ""]) {
      expect(isVariantType(type)).toBe(false);
    }
  });

  it("say the glossary's words for the rest", () => {
    expect(VARIANT_ERRORS.unavailable).toBe("Not available for this type yet.");
  });

  it("refuse with the rationale feature's three sentences", () => {
    expect(VARIANT_ERRORS.off).toBe("AI is off for this workspace.");
    expect(VARIANT_ERRORS.capReached).toBe("This month's AI allowance is used up.");
    expect(VARIANT_ERRORS.rateLimited).toBe("Try again in a few minutes.");
    for (const sentence of Object.values(VARIANT_ERRORS)) {
      expect(sentence).not.toMatch(/budget/i);
    }
  });
});

describe("stemOverlap", () => {
  const original =
    "A client 2 hours after a hip replacement has a heart rate of 124/min. Which action should the nurse take first?";

  it("is the share of the variant's word runs found in the original's stem", () => {
    expect(stemOverlap(original, original)).toBe(1);
    expect(stemOverlap("Completely different words about insulin and glucose", original)).toBe(0);
  });

  it("reads past case, punctuation and markdown", () => {
    expect(stemOverlap(`**${original.toUpperCase()}**`, original)).toBe(1);
  });

  it("flags a variant that only changes a number or two", () => {
    const close =
      "A client 3 hours after a hip replacement has a heart rate of 130/min. Which action should the nurse take first?";
    expect(stemOverlap(close, original)).toBeGreaterThanOrEqual(VERY_CLOSE_SHARE);
    expect(isVeryClose(close, original)).toBe(true);
  });

  it("does not flag a new client and presentation that keeps the question's last words", () => {
    const fresh =
      "An older adult with pneumonia becomes newly confused and has an oxygen saturation of 86% on room air. Which action should the nurse take first?";
    expect(stemOverlap(fresh, original)).toBeLessThan(VERY_CLOSE_SHARE);
    expect(isVeryClose(fresh, original)).toBe(false);
  });

  it("compares single words when a stem is too short for runs, and nothing when it is empty", () => {
    expect(stemOverlap("Insulin dose?", "What insulin dose?")).toBe(1);
    expect(stemOverlap("", original)).toBe(0);
    expect(isVeryClose("", "")).toBe(false);
  });
});

describe("variantDraftedPaths", () => {
  it("marks the question, its key and every rationale it came with as drafted", () => {
    const item = FIXTURES.multiple_choice.canonical as Item;
    const perElement = Object.keys(item.rationale.perElement ?? {});
    expect(variantDraftedPaths(item)).toEqual(
      [
        "answerKey",
        "content",
        "rationale.general",
        ...perElement.map((id) => `rationale.perElement.${id}`),
        "stem",
      ].sort(),
    );
  });

  it("marks no rationale the variant does not have", () => {
    const item = { ...FIXTURES.matrix_multiple_choice.canonical, rationale: {} } as Item;
    expect(variantDraftedPaths(item)).toEqual(["answerKey", "content", "stem"]);
  });
});
