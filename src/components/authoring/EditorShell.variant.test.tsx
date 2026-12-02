import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { toMultipleChoiceForm } from "@/lib/authoring/forms/multipleChoice";
import { CONFIRM_KEY_BUTTON_ID } from "@/lib/authoring/variant";
import { FIXTURES } from "@/lib/ngn/fixtures";
import { ANSWER_KEY_UNCONFIRMED } from "@/lib/ngn/quality";
import { multipleChoiceItemSchema } from "@/lib/ngn/schemas";
import { ItemEditorHostContext, type ItemEditorHost } from "./ItemEditorHost";
import { MultipleChoiceEditor } from "./MultipleChoiceEditor";

// #623, ADR 0018 rule 3 and decision 9: a variant whose key the teacher has not confirmed cannot
// be published from the editor, says why beside Publish, and offers no suggested rationale.

const saved = () =>
  toMultipleChoiceForm(multipleChoiceItemSchema.parse(FIXTURES.multiple_choice.canonical));

function setup(host: Partial<ItemEditorHost>) {
  const onPublish = vi.fn(async () => ({ ok: true }));
  const suggest = vi.fn();
  render(
    <>
      <button type="button" id={CONFIRM_KEY_BUTTON_ID}>
        Confirm answer key
      </button>
      <ItemEditorHostContext.Provider
        value={{ inCaseStudy: false, ai: { drafted: [], suggest }, ...host }}
      >
        <MultipleChoiceEditor
          initialValues={saved()}
          onSaveDraft={vi.fn(async () => ({ ok: true }))}
          onPublish={onPublish}
        />
      </ItemEditorHostContext.Provider>
    </>,
  );
  return { onPublish, user: userEvent.setup({ delay: null }) };
}

describe("EditorShell on a variant whose key is not confirmed", () => {
  it("does not publish a whole, valid question, and says why", async () => {
    const { onPublish, user } = setup({ keyUnconfirmed: true });
    const publish = screen.getByRole("button", { name: "Publish" });
    expect(publish).toHaveAttribute("aria-disabled", "true");
    await user.click(publish);
    expect(onPublish).not.toHaveBeenCalled();
    expect(screen.getAllByText(ANSWER_KEY_UNCONFIRMED.message).length).toBeGreaterThan(0);
  });

  it("takes the teacher to Confirm answer key from the problem", async () => {
    const { user } = setup({ keyUnconfirmed: true });
    await user.click(screen.getByRole("button", { name: "Publish" }));
    const problem = screen.getAllByRole("button", { name: ANSWER_KEY_UNCONFIRMED.message }).at(0);
    await user.click(problem!);
    expect(screen.getByRole("button", { name: "Confirm answer key" })).toHaveFocus();
  });

  it("offers no suggested rationale until the key is confirmed", () => {
    setup({ keyUnconfirmed: true });
    expect(screen.queryByRole("button", { name: "Suggest a rationale" })).not.toBeInTheDocument();
  });

  it("publishes, and offers a suggestion, once the key is confirmed", async () => {
    const { onPublish, user } = setup({ keyUnconfirmed: false });
    expect(screen.getByRole("button", { name: "Suggest a rationale" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Publish" }));
    expect(onPublish).toHaveBeenCalledTimes(1);
  });
});
