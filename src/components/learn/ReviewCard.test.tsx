import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  HOME_FIXTURE_ASSIGNMENTS,
  HOME_FIXTURE_CLASSES,
  HOME_FIXTURE_HISTORY,
  HOME_FIXTURE_LIVE,
  HOME_FIXTURE_PRACTICE,
  HOME_FIXTURE_PROGRESS,
  HOME_FIXTURE_STEPS,
} from "@/lib/learn/studentHomeFixture";
import { ReviewCard } from "./ReviewCard";
import { StudentHome, type StudentHomeProps } from "./StudentHome";

vi.mock("@/app/join/codeActions", () => ({ openJoinCode: vi.fn() }));

const start = vi.fn(async () => ({ error: null }));

const HOME: StudentHomeProps = {
  classes: HOME_FIXTURE_CLASSES,
  assignments: HOME_FIXTURE_ASSIGNMENTS,
  progress: HOME_FIXTURE_PROGRESS,
  practice: HOME_FIXTURE_PRACTICE,
  history: HOME_FIXTURE_HISTORY,
  steps: HOME_FIXTURE_STEPS,
  live: HOME_FIXTURE_LIVE,
  joinClass: vi.fn(async () => ({ status: "idle" as const })),
  startReview: start,
};

const region = () => screen.getByRole("region", { name: "Review" });

describe("the Review card (#628)", () => {
  it("with questions due: says how many, with Start", () => {
    render(<ReviewCard card={{ kind: "due", count: 5 }} start={start} />);
    expect(within(region()).getByText("5 questions to review today")).toBeInTheDocument();
    const button = within(region()).getByRole("button", { name: "Start" });
    expect(button).toHaveAttribute("type", "submit");
    // A screen reader hears what Start starts.
    expect(button).toHaveAccessibleDescription("5 questions to review today");
  });

  it("with nothing due but some waiting: says when the next one comes back, with no Start", () => {
    render(<ReviewCard card={{ kind: "waiting", next: "Thursday" }} start={start} />);
    expect(
      within(region()).getByText("Nothing to review today. Next: Thursday."),
    ).toBeInTheDocument();
    expect(within(region()).queryByRole("button")).toBeNull();
  });

  it("when the count did not load: says so, with no Start", () => {
    render(<ReviewCard card={{ kind: "failed" }} start={start} />);
    expect(
      within(region()).getByText("Your review did not load. Reload the page."),
    ).toBeInTheDocument();
    expect(within(region()).queryByRole("button")).toBeNull();
  });

  it("starts by keyboard, and says why when the sitting could not start", async () => {
    const refuse = vi.fn(async () => ({ error: "Nothing is due to review now. Reload the page." }));
    render(<ReviewCard card={{ kind: "due", count: 1 }} start={refuse} />);
    within(region()).getByRole("button", { name: "Start" }).focus();
    await act(async () => {
      await userEvent.keyboard("{Enter}");
    });
    expect(refuse).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Nothing is due to review now. Reload the page.",
    );
  });

  it("has no streak, badge, count of days or celebration in any state", () => {
    for (const card of [
      { kind: "due", count: 3 },
      { kind: "waiting", next: "tomorrow" },
    ] as const) {
      const { container, unmount } = render(<ReviewCard card={card} start={start} />);
      expect(container.textContent).not.toMatch(/streak|in a row|badge|great|well done|!/i);
      unmount();
    }
  });
});

describe("the Review card on the student home (#628)", () => {
  it("sits above the assignments list", () => {
    render(<StudentHome {...HOME} review={{ kind: "due", count: 2 }} />);
    const assignments = screen.getByRole("heading", { level: 2, name: "Assignments" });
    expect(
      region().compareDocumentPosition(assignments) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("is not drawn when nothing is on the list", () => {
    render(<StudentHome {...HOME} review={null} />);
    expect(screen.queryByRole("region", { name: "Review" })).toBeNull();
    expect(screen.queryByText(/to review/)).toBeNull();
  });

  it("says it did not load, and the rest of the home is drawn as ever", () => {
    render(<StudentHome {...HOME} review={{ kind: "failed" }} />);
    expect(
      within(region()).getByText("Your review did not load. Reload the page."),
    ).toBeInTheDocument();
    for (const name of ["Assignments", "Results", "Live sessions", "Practice"]) {
      expect(screen.getByRole("heading", { level: 2, name })).toBeInTheDocument();
    }
  });
});
