import { describe, expect, it } from "vitest";
import { editorFor, storedItemOf } from "@/components/authoring/editorFor";
import { FIXTURES } from "@/lib/ngn/fixtures";
import { ITEM_TYPES } from "@/lib/ngn/labels";
import type { Item } from "@/lib/ngn/schemas";
import { toItemRow } from "@/lib/supabase/itemRows";
import {
  DRAFTED_GENERAL,
  draftedElementPath,
  isEmptyField,
  keptDraftedMarks,
  rationaleFieldsOf,
} from "./rationaleSuggestion";

const formOf = (type: (typeof ITEM_TYPES)[number]) => {
  const item = FIXTURES[type].canonical;
  const editor = editorFor(item.id, type, storedItemOf(toItemRow(item as Item)));
  if (!editor) throw new Error(`no editor for ${type}`);
  return editor.initialValues;
};

describe("rationaleFieldsOf", () => {
  it("lists the general box first for every type", () => {
    for (const type of ITEM_TYPES) {
      const [first] = rationaleFieldsOf(type, formOf(type));
      expect(first).toMatchObject({ key: "general", field: "rationaleGeneral", name: "Rationale" });
    }
  });

  it("lists one box per option, row, blank or step where the editor has them", () => {
    const multiple = rationaleFieldsOf("multiple_response", formOf("multiple_response"));
    const options = FIXTURES.multiple_response.canonical.content.options;
    expect(multiple.slice(1).map((field) => field.key)).toEqual(options.map((o) => o.id));
    expect(multiple[1]).toMatchObject({
      field: "options.0.rationale",
      name: "Option A",
      path: draftedElementPath(options[0].id),
      about: options[0].label,
    });
    expect(
      rationaleFieldsOf("matrix_multiple_choice", formOf("matrix_multiple_choice"))[1],
    ).toMatchObject({ field: "rows.0.rationale", name: "Row 1" });
    expect(rationaleFieldsOf("dropdown_cloze", formOf("dropdown_cloze"))[1]).toMatchObject({
      field: "blanks.0.rationale",
      name: "Blank 1",
    });
    expect(rationaleFieldsOf("dragdrop_rationale", formOf("dragdrop_rationale"))[1]).toMatchObject({
      field: "blanks.0.rationale",
    });
    expect(rationaleFieldsOf("ordered_response", formOf("ordered_response"))[1]).toMatchObject({
      field: "steps.0.rationale",
      name: "Step 1",
    });
  });

  it("lists only the general box for types whose editor has no per-element rationale", () => {
    for (const type of ["bowtie", "dropdown_table", "highlight_text", "highlight_table"] as const) {
      expect(rationaleFieldsOf(type, formOf(type))).toHaveLength(1);
    }
  });

  it("reads what each box holds, and survives a form that is not one", () => {
    const fields = rationaleFieldsOf("multiple_choice", {
      rationaleGeneral: "Why.",
      options: [{ id: "a", label: "A", rationale: "" }, { label: "no id" }, "junk"],
    });
    expect(fields.map((field) => [field.key, field.text])).toEqual([
      ["general", "Why."],
      ["a", ""],
    ]);
    expect(rationaleFieldsOf("multiple_choice", null)).toEqual([
      expect.objectContaining({ key: "general", text: "" }),
    ]);
    expect(rationaleFieldsOf("multiple_choice", { options: "nope", rationaleGeneral: 3 })).toEqual([
      expect.objectContaining({ key: "general", text: "" }),
    ]);
  });
});

describe("isEmptyField", () => {
  it("treats space as empty and any word as written", () => {
    expect(isEmptyField("  \n")).toBe(true);
    expect(isEmptyField(" x ")).toBe(false);
  });
});

describe("keptDraftedMarks", () => {
  const rationale = {
    general: { kind: "markdown", value: "Why." },
    perElement: { a: { kind: "markdown", value: "Because." }, b: { kind: "markdown", value: " " } },
  };

  it("keeps a mark while its rationale has text, once each, sorted", () => {
    expect(
      keptDraftedMarks(
        [draftedElementPath("a"), DRAFTED_GENERAL, DRAFTED_GENERAL, draftedElementPath("b")],
        rationale,
      ),
    ).toEqual([DRAFTED_GENERAL, draftedElementPath("a")]);
  });

  it("drops a mark whose box was emptied or whose option is gone", () => {
    expect(keptDraftedMarks([DRAFTED_GENERAL, draftedElementPath("gone")], {})).toEqual([]);
  });

  it("refuses anything that is not a list of well formed paths", () => {
    expect(keptDraftedMarks("rationale.general", rationale)).toEqual([]);
    expect(keptDraftedMarks([3, "", "1bad", "<b>", "x".repeat(201)], rationale)).toEqual([]);
    expect(keptDraftedMarks(["rationale.other"], rationale)).toEqual([]);
  });

  it("passes another feature's marks through", () => {
    expect(keptDraftedMarks(["stem"], null)).toEqual(["stem"]);
  });

  it("keeps at most 200", () => {
    const many = Array.from({ length: 250 }, (_, index) => `stem${index}`);
    expect(keptDraftedMarks(many, rationale)).toHaveLength(200);
  });
});
