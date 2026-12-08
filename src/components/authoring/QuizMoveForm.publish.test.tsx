import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { PUBLISH_ALL, type PublishDraftsState } from "@/lib/authoring/bulkPublish";
import { PublishAllDrafts, type PublishDraftsAction } from "./PublishDrafts";
import { QuizMoveForm } from "./QuizMoveForm";
import { SelectAllRows } from "./SelectAllRows";

const FORM = "selection-form";
const ITEM = "7f5e5b90-3c4d-4e6f-8a71-2c3d4e5f6a01";
const OTHER = "7f5e5b90-3c4d-4e6f-8a71-2c3d4e5f6a03";
const CASE = "7f5e5b90-3c4d-4e6f-8a71-2c3d4e5f6a02";

/** The quiz page's shape: Select all and the rows' checkboxes outside the selection form. */
function draw(publish?: PublishDraftsAction) {
  return render(
    <>
      <QuizMoveForm id={FORM} folders={[]} quizzes={[]} staysBehind={[]} publish={publish} />
      <SelectAllRows formId={FORM} />
      <ul>
        <li>
          <input type="checkbox" form={FORM} name="item" value={ITEM} aria-label="Select Pain" />
        </li>
        <li>
          <input type="checkbox" form={FORM} name="item" value={OTHER} aria-label="Select Fever" />
        </li>
        <li>
          <input
            type="checkbox"
            form={FORM}
            name="caseStudy"
            value={CASE}
            aria-label="Select Mr. Lee"
          />
        </li>
      </ul>
    </>,
  );
}

const done = (message: string, refusals: string[] = []): PublishDraftsState => ({
  status: "done",
  message,
  refusals,
});

describe("SelectAllRows", () => {
  it("checks every question on the page, and the bar counts them", async () => {
    draw(vi.fn<PublishDraftsAction>());
    await userEvent.click(screen.getByRole("checkbox", { name: "Select all questions" }));
    expect(screen.getByRole("checkbox", { name: "Select Pain" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Select Fever" })).toBeChecked();
    // Case studies keep their own boxes.
    expect(screen.getByRole("checkbox", { name: "Select Mr. Lee" })).not.toBeChecked();
    expect(screen.getByText("2 selected")).toBeInTheDocument();
  });

  it("is mixed while only some are checked, and clears them all once all are", async () => {
    draw(vi.fn<PublishDraftsAction>());
    const all = screen.getByRole("checkbox", { name: "Select all questions" });
    await userEvent.click(screen.getByRole("checkbox", { name: "Select Pain" }));
    expect(all).toHaveProperty("indeterminate", true);
    expect(all).not.toBeChecked();
    await userEvent.click(screen.getByRole("checkbox", { name: "Select Fever" }));
    expect(all).toBeChecked();
    await userEvent.click(all);
    expect(screen.getByRole("checkbox", { name: "Select Pain" })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Select Fever" })).not.toBeChecked();
  });

  it("draws nothing where there are no question rows", () => {
    render(<SelectAllRows formId="nowhere" />);
    expect(screen.queryByRole("checkbox")).toBeNull();
  });
});

describe("QuizMoveForm: publish", () => {
  it("publishes only the checked questions and says what happened", async () => {
    const publish = vi.fn<PublishDraftsAction>(async () => done("Published 2 questions."));
    draw(publish);
    await userEvent.click(screen.getByRole("checkbox", { name: "Select all questions" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "Select Mr. Lee" }));
    await userEvent.click(screen.getByRole("button", { name: "Publish selected" }));

    await waitFor(() => expect(publish).toHaveBeenCalledTimes(1));
    const data = publish.mock.calls[0]![1];
    expect(data.getAll("item")).toEqual([ITEM, OTHER]);
    expect(data.getAll("caseStudy")).toEqual([]);
    expect(await screen.findByRole("status")).toHaveTextContent("Published 2 questions.");
    // Done with nothing kept back: the checks clear.
    await waitFor(() =>
      expect(screen.getByRole("checkbox", { name: "Select Pain" })).not.toBeChecked(),
    );
  });

  it("keeps the checks and lists why drafts stayed", async () => {
    const line = "1 question has no rationale yet. Write one, then publish.";
    draw(vi.fn<PublishDraftsAction>(async () => done("Published 1 question.", [line])));
    await userEvent.click(screen.getByRole("checkbox", { name: "Select all questions" }));
    await userEvent.click(screen.getByRole("button", { name: "Publish selected" }));
    const status = await screen.findByRole("status");
    expect(within(status).getByText(line)).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Select Pain" })).toBeChecked();
    await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText(line)).toBeNull();
  });

  it("shows a refusal as an alert", async () => {
    draw(
      vi.fn<PublishDraftsAction>(async () => ({
        status: "error",
        error: "Nothing was published.",
        refusals: [],
      })),
    );
    await userEvent.click(screen.getByRole("checkbox", { name: "Select Pain" }));
    await userEvent.click(screen.getByRole("button", { name: "Publish selected" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Nothing was published.");
  });

  it("offers no Publish selected without the action", async () => {
    draw();
    await userEvent.click(screen.getByRole("checkbox", { name: "Select Pain" }));
    expect(screen.queryByRole("button", { name: "Publish selected" })).toBeNull();
  });
});

describe("PublishAllDrafts", () => {
  it("asks first, naming how many, then publishes every draft", async () => {
    const publish = vi.fn<PublishDraftsAction>(async () => done("Published 3 questions."));
    render(<PublishAllDrafts action={publish} drafts={3} />);
    await userEvent.click(screen.getByRole("button", { name: "Publish all 3 drafts" }));
    const dialog = await screen.findByRole("dialog", { name: "Publish 3 drafts?" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Publish" }));
    await waitFor(() => expect(publish).toHaveBeenCalledTimes(1));
    expect(publish.mock.calls[0]![1].get(PUBLISH_ALL)).toBe("1");
    expect(await screen.findByRole("status")).toHaveTextContent("Published 3 questions.");
  });

  it("publishes nothing when cancelled, and offers nothing with no drafts", async () => {
    const publish = vi.fn<PublishDraftsAction>();
    const { rerender } = render(<PublishAllDrafts action={publish} drafts={1} />);
    await userEvent.click(screen.getByRole("button", { name: "Publish 1 draft" }));
    const dialog = await screen.findByRole("dialog", { name: "Publish 1 draft?" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(publish).not.toHaveBeenCalled();
    rerender(<PublishAllDrafts action={publish} drafts={0} />);
    expect(screen.queryByRole("button", { name: /Publish/ })).toBeNull();
  });
});
