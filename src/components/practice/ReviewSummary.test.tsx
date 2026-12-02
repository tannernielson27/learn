import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { ResultRow } from "@/lib/assignments/resultsSummary";
import { ReviewSummary, type ReviewSummaryProps } from "./ReviewSummary";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const row = (id: string, points: number): ResultRow => ({
  id,
  number: Number(id.slice(1)),
  stem: `Question ${id}`,
  step: null,
  points,
  maxPoints: 1,
  verdict: points >= 1 ? "full" : "none",
});

const BASE: ReviewSummaryProps = {
  rows: [row("q1", 1), row("q2", 0), row("q3", 1)],
  returns: [{ kind: "back", days: 3 }, { kind: "back", days: 1 }, { kind: "learned" }],
  next: { more: 0, next: "Thursday" },
  reviewMore: vi.fn(async () => ({ error: null })),
  onReview: vi.fn(),
};

describe("the end of a review sitting (#628)", () => {
  it("says how many were right, how many are coming back, and when the next one is due", () => {
    render(<ReviewSummary {...BASE} />);
    expect(screen.getByRole("heading", { level: 2, name: "Review finished" })).toBeInTheDocument();
    expect(screen.getByText("2 of 3 right")).toBeInTheDocument();
    expect(screen.getByText("2 coming back")).toBeInTheDocument();
    expect(screen.getByText("1 learned")).toBeInTheDocument();
    expect(screen.getByText("Next: Thursday.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Review more" })).toBeNull();
    expect(screen.getByRole("link", { name: "Back to your classes" })).toHaveAttribute(
      "href",
      "/learn",
    );
  });

  it("offers Review more when more are due, by keyboard", async () => {
    const reviewMore = vi.fn(async () => ({ error: null }));
    render(<ReviewSummary {...BASE} reviewMore={reviewMore} next={{ more: 4, next: null }} />);
    expect(screen.getByText("4 more to review today")).toBeInTheDocument();
    const more = screen.getByRole("button", { name: "Review more" });
    more.focus();
    await act(async () => {
      await userEvent.keyboard("{Enter}");
    });
    expect(reviewMore).toHaveBeenCalledTimes(1);
  });

  it("says nothing is waiting when the list is done, and leaves the count out when unknown", () => {
    const { unmount } = render(<ReviewSummary {...BASE} next={{ more: 0, next: null }} />);
    expect(screen.getByText("Nothing else is waiting.")).toBeInTheDocument();
    unmount();
    // A right answer reopened after a reload has no line: the count would be a guess.
    render(<ReviewSummary {...BASE} returns={[undefined, { kind: "back", days: 1 }, undefined]} />);
    expect(screen.getByText("2 of 3 right")).toBeInTheDocument();
    expect(screen.queryByText(/coming back/)).toBeNull();
    expect(screen.queryByText(/learned/)).toBeNull();
  });

  it("leaves when the next is due out when its read failed", () => {
    render(<ReviewSummary {...BASE} next={null} />);
    expect(screen.queryByText(/^Next:/)).toBeNull();
    expect(screen.queryByText("Nothing else is waiting.")).toBeNull();
  });

  it("opens the answers again", async () => {
    const onReview = vi.fn();
    render(<ReviewSummary {...BASE} onReview={onReview} />);
    await userEvent.click(screen.getByRole("button", { name: "Look at your answers again" }));
    expect(onReview).toHaveBeenCalledTimes(1);
  });

  it("has no celebration, streak or count of days", () => {
    const { container } = render(
      <ReviewSummary {...BASE} rows={[row("q1", 1)]} returns={[{ kind: "learned" }]} />,
    );
    expect(container.textContent).not.toMatch(/streak|in a row|badge|great|well done|!/i);
  });
});
