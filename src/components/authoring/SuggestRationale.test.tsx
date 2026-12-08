import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  fromMultipleResponseForm,
  toMultipleResponseForm,
  type MultipleResponseFormValues,
} from "@/lib/authoring/forms/multipleResponse";
import {
  DRAFTED_GENERAL,
  SUGGEST_ERRORS,
  draftedElementPath,
  type SuggestRationaleResult,
} from "@/lib/authoring/rationaleSuggestion";
import { FIXTURES } from "@/lib/ngn/fixtures";
import { multipleResponseItemSchema } from "@/lib/ngn/schemas";
import type { SaveResult } from "./EditorShell";
import { ItemEditorHostContext, type ItemEditorHost } from "./ItemEditorHost";
import { MultipleResponseEditor } from "./MultipleResponseEditor";

// #622: Suggest a rationale in the question editor, with the Server Action stood in for.

const TEACHER_WORDS = "My own words about oxygen saturation.";

/** A select-all question, keyed, with no rationale except the teacher's for option B. */
function keyedForm(): MultipleResponseFormValues {
  const form = toMultipleResponseForm(
    multipleResponseItemSchema.parse(FIXTURES.multiple_response.canonical),
  );
  return {
    ...form,
    rationaleGeneral: "",
    options: form.options.map((option) => ({
      ...option,
      rationale: option.id === "opt_b" ? TEACHER_WORDS : "",
    })),
  };
}

const SUGGESTED: SuggestRationaleResult = {
  status: "suggested",
  general: "Fast breathing, low saturation and new confusion point to worsening pneumonia.",
  perElement: {
    opt_a: "A rate of 28 is a sign of respiratory distress.",
    opt_d: "New confusion can mean the brain is short of oxygen.",
  },
};

interface Setup {
  suggest?: () => Promise<SuggestRationaleResult>;
  initialValues?: MultipleResponseFormValues;
  host?: Partial<ItemEditorHost>;
  drafted?: string[];
}

function setup({ suggest, initialValues = keyedForm(), host = {}, drafted = [] }: Setup = {}) {
  const save = vi.fn<
    (values: MultipleResponseFormValues, drafted?: readonly string[]) => Promise<SaveResult>
  >(async () => ({ ok: true }));
  const publish = vi.fn(async () => ({ ok: true }));
  const user = userEvent.setup({ delay: null });
  render(
    <ItemEditorHostContext.Provider
      value={{ inCaseStudy: false, ai: { drafted, suggest }, ...host }}
    >
      <MultipleResponseEditor
        initialValues={initialValues}
        onSaveDraft={save}
        onPublish={publish}
      />
    </ItemEditorHostContext.Provider>,
  );
  return { user, save, publish };
}

const general = () => screen.getByLabelText("Rationale") as HTMLTextAreaElement;
const why = (letter: string) =>
  screen.getByLabelText(`Why option ${letter} is right or wrong (optional)`) as HTMLTextAreaElement;
const suggestButton = () => screen.getByRole("button", { name: "Suggest a rationale" });

/** Every rationale box's text, general first. */
const boxes = () => [general().value, ...["A", "B", "C", "D", "E", "F"].map((l) => why(l).value)];

describe("Suggest a rationale", () => {
  it("is not offered when drafting is off (no bound action)", () => {
    setup();
    expect(screen.queryByRole("button", { name: "Suggest a rationale" })).not.toBeInTheDocument();
  });

  it("is not offered in a Save-only editor (the AI import review screen)", () => {
    setup({ suggest: vi.fn(), host: { saveOnly: true } });
    expect(screen.queryByRole("button", { name: "Suggest a rationale" })).not.toBeInTheDocument();
  });

  it("is enabled only for a complete, valid key, and says why not", async () => {
    const suggest = vi.fn(async () => SUGGESTED);
    const noKey = keyedForm();
    noKey.options = noKey.options.map((option) => ({ ...option, correct: false }));
    setup({ suggest, initialValues: noKey });
    expect(suggestButton()).toBeDisabled();
    expect(suggestButton()).toHaveAccessibleDescription(
      "Mark a complete answer key to ask for a suggested rationale.",
    );
  });

  it("asks the teacher to save first, so the suggestion explains the saved key", async () => {
    const { user } = setup({ suggest: vi.fn(async () => SUGGESTED) });
    expect(suggestButton()).toBeEnabled();
    await user.type(screen.getByLabelText("Question stem"), " More.");
    expect(suggestButton()).toBeDisabled();
    expect(suggestButton()).toHaveAccessibleDescription(
      "Save your changes first. A suggestion explains the saved answer key.",
    );
  });

  it("shows each suggestion beside its box and changes nothing until the teacher chooses", async () => {
    const suggest = vi.fn(async () => SUGGESTED);
    const { user, save } = setup({ suggest });
    const before = boxes();
    await user.click(suggestButton());
    expect(
      await screen.findByRole("group", { name: "Suggestion for Rationale" }),
    ).toHaveTextContent(SUGGESTED.status === "suggested" ? (SUGGESTED.general ?? "") : "");
    expect(screen.getByRole("group", { name: "Suggestion for Option A" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Suggestion for Option D" })).toBeInTheDocument();
    expect(
      screen.queryByRole("group", { name: "Suggestion for Option B" }),
    ).not.toBeInTheDocument();
    expect(screen.getByText(/3 suggestions are ready/)).toBeInTheDocument();
    expect(boxes()).toEqual(before);
    expect(save).not.toHaveBeenCalled();
  });

  it("Use all fills the empty boxes only, keeps the key and scoring, and saves the marks", async () => {
    const initial = keyedForm();
    const { user, save } = setup({ suggest: async () => SUGGESTED, initialValues: initial });
    await user.click(suggestButton());
    await screen.findByRole("group", { name: "Suggestion for Rationale" });
    // The teacher writes in option D's box while the suggestion waits.
    await user.type(why("D"), "Mine.");
    expect(screen.getByRole("button", { name: "Use suggestion for Option D" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Use all" }));
    expect(general().value).toBe(SUGGESTED.status === "suggested" ? SUGGESTED.general : "");
    expect(why("A").value).toBe("A rate of 28 is a sign of respiratory distress.");
    expect(why("B").value).toBe(TEACHER_WORDS);
    expect(why("D").value).toBe("Mine.");
    expect(screen.getAllByText("Drafted with AI")).toHaveLength(2);

    await user.click(screen.getByRole("button", { name: "Save draft" }));
    expect(save).toHaveBeenCalledTimes(1);
    const [values, drafted] = save.mock.calls[0];
    expect([...(drafted ?? [])].sort()).toEqual([DRAFTED_GENERAL, draftedElementPath("opt_a")]);
    const after = fromMultipleResponseForm(values);
    const was = fromMultipleResponseForm(initial);
    expect(after.answerKey).toEqual(was.answerKey);
    expect(after.scoring).toEqual(was.scoring);
    expect(after.content).toEqual(was.content);
  });

  it("Use fills one box, Edit fills one and moves there, Dismiss leaves it as it was", async () => {
    const { user } = setup({ suggest: async () => SUGGESTED });
    await user.click(suggestButton());
    await screen.findByRole("group", { name: "Suggestion for Rationale" });

    await user.click(screen.getByRole("button", { name: "Use suggestion for Option A" }));
    expect(why("A").value).toBe("A rate of 28 is a sign of respiratory distress.");
    expect(why("A")).toHaveFocus();

    await user.click(screen.getByRole("button", { name: "Edit suggestion for Option D" }));
    expect(why("D")).toHaveFocus();
    await user.type(why("D"), " Edited.");
    expect(why("D").value).toBe("New confusion can mean the brain is short of oxygen. Edited.");

    await user.click(screen.getByRole("button", { name: "Dismiss suggestion for Rationale" }));
    expect(general().value).toBe("");
    expect(general()).toHaveFocus();
    expect(screen.queryByRole("group", { name: /Suggestion for/ })).not.toBeInTheDocument();
    // An edited suggestion keeps its mark (ADR 0018 rule 4); an emptied box loses it.
    expect(screen.getAllByText("Drafted with AI")).toHaveLength(2);
    await user.clear(why("A"));
    expect(screen.getAllByText("Drafted with AI")).toHaveLength(1);
  });

  it("works by keyboard alone: suggest, use and dismiss", async () => {
    const { user } = setup({ suggest: async () => SUGGESTED });
    suggestButton().focus();
    await user.keyboard("{Enter}");
    await screen.findByRole("group", { name: "Suggestion for Rationale" });
    screen.getByRole("button", { name: "Use suggestion for Rationale" }).focus();
    await user.keyboard("{Enter}");
    expect(general().value).not.toBe("");
    expect(general()).toHaveFocus();
    screen.getByRole("button", { name: "Dismiss suggestion for Option A" }).focus();
    await user.keyboard(" ");
    expect(why("A").value).toBe("");
    expect(why("A")).toHaveFocus();
  });

  it.each<[string, () => Promise<SuggestRationaleResult>, string]>([
    [
      "off",
      async () => ({ status: "refused", error: SUGGEST_ERRORS.off }),
      "AI is off for this workspace.",
    ],
    [
      "cap reached",
      async () => ({ status: "refused", error: SUGGEST_ERRORS.capReached }),
      "This month's AI allowance is used up.",
    ],
    [
      "rate limited",
      async () => ({ status: "refused", error: SUGGEST_ERRORS.rateLimited }),
      "Try again in a few minutes.",
    ],
    [
      "model error",
      async () => ({ status: "refused", error: SUGGEST_ERRORS.failed }),
      SUGGEST_ERRORS.failed,
    ],
    [
      "a request that fails outright",
      async () => {
        throw new Error("network");
      },
      SUGGEST_ERRORS.failed,
    ],
  ])("%s: says so in one sentence and leaves the form as it was", async (_state, suggest, text) => {
    const { user, save } = setup({ suggest });
    const before = boxes();
    await user.click(suggestButton());
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(boxes()).toEqual(before);
    expect(screen.queryByRole("group", { name: /Suggestion for/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Use all" })).not.toBeInTheDocument();
    // Nothing unsaved was made: the form still matches what was saved.
    expect(suggestButton()).toBeEnabled();
    expect(save).not.toHaveBeenCalled();
  });

  it("shows the model's note when it cannot explain the key, and no rationale", async () => {
    const { user } = setup({
      suggest: async () => ({ status: "note", note: "Option C also reads as correct." }),
    });
    const before = boxes();
    await user.click(suggestButton());
    expect(await screen.findByText(/Option C also reads as correct\./)).toHaveTextContent(
      "No rationale was suggested.",
    );
    expect(boxes()).toEqual(before);
    expect(screen.queryByRole("group", { name: /Suggestion for/ })).not.toBeInTheDocument();
  });

  it("renders whatever the model wrote as text, never as HTML", async () => {
    const markup = '<img src="x" onerror="alert(1)"><b>bold</b>';
    const { user } = setup({
      suggest: async () => ({ status: "suggested", general: markup, perElement: {} }),
    });
    await user.click(suggestButton());
    const group = await screen.findByRole("group", { name: "Suggestion for Rationale" });
    expect(group).toHaveTextContent(markup);
    expect(group.querySelector("img, b")).toBeNull();
  });

  it("shows the marks a question was saved with, beside boxes that have text", () => {
    const form = { ...keyedForm(), rationaleGeneral: "Kept from a suggestion." };
    setup({ initialValues: form, drafted: [DRAFTED_GENERAL, draftedElementPath("opt_a")] });
    // Option A's box is empty, so only the general mark shows.
    expect(screen.getAllByText("Drafted with AI")).toHaveLength(1);
  });

  it("does not offer a box the teacher filled while Claude was writing", async () => {
    let finish: (result: SuggestRationaleResult) => void = () => {};
    const { user } = setup({
      suggest: () => new Promise((resolve) => (finish = resolve)),
    });
    await user.click(suggestButton());
    expect(screen.getByText("Asking the AI for a suggestion…")).toBeInTheDocument();
    await user.type(why("A"), "Typed meanwhile.");
    await act(async () => finish(SUGGESTED));
    expect(
      screen.queryByRole("group", { name: "Suggestion for Option A" }),
    ).not.toBeInTheDocument();
    expect(
      within(document.body).getByRole("group", { name: "Suggestion for Option D" }),
    ).toBeInTheDocument();
  });
});
