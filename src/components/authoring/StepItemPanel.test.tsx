import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const startStepItem =
  vi.fn<(id: string, position: number, type: string) => Promise<{ error: string }>>();
const refresh = vi.fn();

vi.mock("@/app/author/case-studies/[caseStudyId]/actions", () => ({
  startStepItem: (...args: [string, number, string]) => startStepItem(...args),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

const { StepItemPanel } = await import("./StepItemPanel");
const { StepTypeChooser } = await import("./StepTypeChooser");

const CASE_ID = "3f8a2b1c-4d5e-4f60-8a7b-9c0d1e2f3a4b";

beforeEach(() => {
  startStepItem.mockReset();
  refresh.mockReset();
});

describe("StepTypeChooser", () => {
  it("starts the step with the chosen type, with no refresh after the action's own render", async () => {
    startStepItem.mockResolvedValue({ error: "" });
    render(<StepTypeChooser caseStudyId={CASE_ID} position={3} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Multiple choice" }));
    expect(startStepItem).toHaveBeenCalledWith(CASE_ID, 3, "multiple_choice");
    // startStepItem revalidates this case study's page: its response carries the one render.
    expect(refresh).not.toHaveBeenCalled();
  });

  it("tells the case study a step has started, so it can keep the author's place", async () => {
    startStepItem.mockResolvedValue({ error: "" });
    const onStepStarted = vi.fn();
    const { ItemEditorHostContext } = await import("./ItemEditorHost");
    render(
      <ItemEditorHostContext.Provider value={{ inCaseStudy: true, onStepStarted }}>
        <StepTypeChooser caseStudyId={CASE_ID} position={3} />
      </ItemEditorHostContext.Provider>,
    );
    await userEvent.setup().click(screen.getByRole("button", { name: "Multiple choice" }));
    expect(onStepStarted).toHaveBeenCalledTimes(1);
  });

  it("says why the step could not be started", async () => {
    startStepItem.mockResolvedValue({ error: "That item is in another bank." });
    render(<StepTypeChooser caseStudyId={CASE_ID} position={3} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Multiple choice" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("That item is in another bank.");
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe("StepItemPanel", () => {
  function setup() {
    render(
      <StepItemPanel caseStudyId={CASE_ID} position={2} typeLabel="Matrix multiple choice">
        <p>The step item editor</p>
      </StepItemPanel>,
    );
    return userEvent.setup();
  }

  it("shows the step's item type and its editor", () => {
    setup();
    expect(screen.getByText("Matrix multiple choice")).toBeInTheDocument();
    expect(screen.getByText("The step item editor")).toBeInTheDocument();
  });

  it("warns that changing the type loses the step's answers, and keeps the item when asked", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Change format" }));
    expect(
      screen.getByText(
        "A new format starts a new question for Step 2. This one's text and answers will be lost.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Keep this question" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Keep this question" }));
    expect(screen.getByText("The step item editor")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Change format" })).toHaveFocus();
  });

  it("offers the types once the author confirms", async () => {
    startStepItem.mockResolvedValue({ error: "" });
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Change format" }));
    await user.click(screen.getByRole("button", { name: "Choose another format" }));
    expect(screen.queryByText("The step item editor")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Bowtie" }));
    expect(startStepItem).toHaveBeenCalledWith(CASE_ID, 2, "bowtie");
  });
});

// #413: a step's editor warns before a draft unpublishes its question, as a question's page does.
describe("StepItemPanel and the step's editor", () => {
  async function renderWithProbe(published: boolean) {
    const { ItemEditorHostContext, useItemEditorHost } = await import("./ItemEditorHost");
    const onDirtyChange = vi.fn();
    const onStepStarted = vi.fn();
    const seen: unknown[] = [];
    function Probe() {
      const host = useItemEditorHost();
      seen.push(host);
      return (
        <>
          <p>{host.published ? "Warned" : "Not warned"}</p>
          <button type="button" onClick={() => host.onPublishedChange?.(false)}>
            Save draft
          </button>
        </>
      );
    }
    render(
      <ItemEditorHostContext.Provider
        value={{ inCaseStudy: true, record: null, onDirtyChange, onStepStarted }}
      >
        <StepItemPanel
          caseStudyId={CASE_ID}
          position={2}
          typeLabel="Multiple choice"
          published={published}
        >
          <Probe />
        </StepItemPanel>
      </ItemEditorHostContext.Provider>,
    );
    return { lastHost: () => seen.at(-1), onDirtyChange, onStepStarted };
  }

  it("tells the editor its question is published, keeping the builder's own host", async () => {
    const { lastHost, onDirtyChange, onStepStarted } = await renderWithProbe(true);
    expect(screen.getByText("Warned")).toBeInTheDocument();
    expect(lastHost()).toMatchObject({
      inCaseStudy: true,
      record: null,
      onDirtyChange,
      onStepStarted,
    });
  });

  it("stops warning once a saved draft has unpublished it", async () => {
    await renderWithProbe(true);
    await userEvent.setup().click(screen.getByRole("button", { name: "Save draft" }));
    expect(screen.getByText("Not warned")).toBeInTheDocument();
  });

  it("does not warn for a draft question", async () => {
    await renderWithProbe(false);
    expect(screen.getByText("Not warned")).toBeInTheDocument();
  });
});
