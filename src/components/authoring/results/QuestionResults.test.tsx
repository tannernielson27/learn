import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { FLAG_WORDS, NO_ANSWERS_YET, RESULTS_FAILED } from "@/lib/authoring/questionResults";
import type { QuestionResults } from "@/lib/authoring/questionResultsData";
import { distributionFor } from "@/lib/live/results";
import { FIXTURES } from "@/lib/ngn/fixtures";
import type { QuestionFlag, QuestionStats } from "@/lib/ngn/questionStats";
import { itemSchema, type Item } from "@/lib/ngn/schemas";
import { NeedsALookLink } from "./NeedsALookLink";
import { QuestionResultsView, RESULTS_PANEL_ID } from "./QuestionResultsPanel";
import { RowResultsLine } from "./RowResults";

const mc = itemSchema.parse(FIXTURES.multiple_choice.canonical) as Item & {
  type: "multiple_choice";
};
const key = mc.answerKey.correctOptionId;
const pulled = mc.content.options.find((option) => option.id !== key)!;

function stats(over: Partial<QuestionStats> = {}): QuestionStats {
  return {
    itemId: mc.id,
    answers: 24,
    uses: 2,
    earlierAnswers: 0,
    unusableAnswers: 0,
    duplicateAnswers: 0,
    howHard: { state: "measured", value: 0.25 },
    split: { full: 6, partial: 0, none: 18 },
    separation: { state: "measured", value: 0.08, usesCounted: 2, answersCounted: 24 },
    choices: { state: "not_read" },
    flags: { state: "checked", raised: [] },
    ...over,
  };
}

const answered = distributionFor(mc, [
  ...Array.from({ length: 6 }, () => ({ type: "multiple_choice", optionId: key })),
  ...Array.from({ length: 18 }, () => ({ type: "multiple_choice", optionId: pulled.id })),
]);

type Read = Extract<QuestionResults, { kind: "read" }>;

const read = (over: Partial<QuestionStats> = {}): Read => ({
  kind: "read",
  stats: stats(over),
  distribution: answered,
  choicesCounted: 24,
});

const panel = () => screen.getByRole("region", { name: "Results" });

describe("a question's row on the quiz page (#617)", () => {
  it("says its answers and its average", () => {
    render(<RowResultsLine row={{ answers: 24, average: 63, flags: [] }} />);
    expect(screen.getByTestId("question-results")).toHaveTextContent("24 answers · Average 63%");
    expect(screen.queryByTestId("question-flag")).toBeNull();
  });

  it.each(Object.values(FLAG_WORDS))("says the flag in plain words: %s", (words) => {
    render(<RowResultsLine row={{ answers: 24, average: 50, flags: [words] }} />);
    expect(screen.getByTestId("question-flag")).toHaveTextContent(words);
  });

  it("says a question nobody has answered has no answers yet", () => {
    render(<RowResultsLine row={undefined} />);
    expect(screen.getByTestId("question-results")).toHaveTextContent("No answers yet");
  });
});

describe("the Needs a look link (#617)", () => {
  it("links to the same view with the filter on", () => {
    render(<NeedsALookLink href="/author/banks/b?look=1" selected={false} />);
    const link = screen.getByRole("link", { name: "Needs a look" });
    expect(link).toHaveAttribute("href", "/author/banks/b?look=1");
    expect(link).not.toHaveAttribute("aria-current");
  });

  it("shows it is on, and takes it off", () => {
    render(<NeedsALookLink href="/author/banks/b" selected />);
    const link = screen.getByRole("link", { name: "Needs a look" });
    expect(link).toHaveAttribute("aria-current", "true");
    expect(link).toHaveAttribute("href", "/author/banks/b");
  });
});

describe("the question page's Results panel (#617)", () => {
  it("is empty before anything is answered", () => {
    render(
      <QuestionResultsView
        results={{ ...read({ answers: 0, howHard: { state: "no_answers" } }), choicesCounted: 0 }}
      />,
    );
    expect(panel()).toHaveAttribute("id", RESULTS_PANEL_ID);
    expect(panel()).toHaveTextContent(NO_ANSWERS_YET);
    expect(screen.queryByText("Average")).toBeNull();
  });

  it("under 20 answers shows only the count and the average, and says why", () => {
    render(
      <QuestionResultsView
        results={read({
          answers: 7,
          howHard: { state: "measured", value: 0.5 },
          separation: { state: "not_enough_answers", answers: 7, needed: 20 },
          flags: { state: "not_enough_answers", answers: 7, needed: 20 },
        })}
      />,
    );
    const figures = within(panel()).getByRole("list", { name: "Figures" });
    expect(figures).toHaveTextContent("Answers7");
    expect(figures).toHaveTextContent("Average50%");
    expect(panel()).toHaveTextContent("Figures need 20 answers. This question has 7.");
    expect(screen.queryByRole("heading", { name: "Separation" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "How the answers fell" })).toBeNull();
    expect(screen.queryByTestId("results-view")).toBeNull();
  });

  it("says earlier answers, from before the key changed, are not counted", () => {
    render(<QuestionResultsView results={read({ earlierAnswers: 5 })} />);
    expect(panel()).toHaveTextContent(
      "5 earlier answers, from before the answer key changed, are not counted.",
    );
  });

  it("says earlier answers even when none are on the current key", () => {
    render(
      <QuestionResultsView
        results={{
          ...read({ answers: 0, earlierAnswers: 3, howHard: { state: "no_answers" } }),
          choicesCounted: 0,
        }}
      />,
    );
    expect(panel()).not.toHaveTextContent(NO_ANSWERS_YET);
    expect(panel()).toHaveTextContent(
      "3 earlier answers, from before the answer key changed, are not counted.",
    );
    expect(panel()).toHaveTextContent("Figures need 20 answers. This question has 0.");
  });

  it("shows every figure in words from 20 answers on", () => {
    render(
      <QuestionResultsView
        results={read({ flags: { state: "checked", raised: ["too_hard", "does_not_separate"] } })}
      />,
    );
    const figures = within(panel()).getByRole("list", { name: "Figures" });
    expect(figures).toHaveTextContent("Answers24");
    expect(figures).toHaveTextContent("Uses2 live sessions and assignments");
    expect(figures).toHaveTextContent("Average25%");
    const marks = within(panel()).getByRole("list", { name: "Marks" });
    expect(marks).toHaveTextContent("Full marks");
    expect(marks).toHaveTextContent("6 of 24 · 25%");
    expect(marks).toHaveTextContent("No marks");
    expect(marks).toHaveTextContent("18 of 24 · 75%");
    expect(within(panel()).getByTestId("separation-figure")).toHaveTextContent("0.08");
    expect(panel()).toHaveTextContent(
      "Students who did well on the rest of the quiz did about as well on this question as everyone else.",
    );
    const look = within(panel()).getByRole("list", { name: "Needs a look" });
    expect(look).toHaveTextContent("Few students got this right");
    expect(look).toHaveTextContent("Did not separate stronger from weaker students");
  });

  it.each<[QuestionFlag[], string]>([
    [["too_easy"], FLAG_WORDS.too_easy],
    [["too_hard"], FLAG_WORDS.too_hard],
    [["does_not_separate"], FLAG_WORDS.does_not_separate],
    [["does_not_separate", "separates_backwards"], FLAG_WORDS.does_not_separate],
    [["wrong_answer_ahead"], FLAG_WORDS.wrong_answer_ahead],
  ])("says the flags %j in plain words", (raised, words) => {
    render(<QuestionResultsView results={read({ flags: { state: "checked", raised } })} />);
    const look = within(panel()).getByRole("list", { name: "Needs a look" });
    expect(within(look).getAllByRole("listitem")).toHaveLength(1);
    expect(look).toHaveTextContent(words);
  });

  it("raises nothing to look at when no flag is raised", () => {
    render(<QuestionResultsView results={read()} />);
    expect(screen.queryByRole("list", { name: "Needs a look" })).toBeNull();
  });

  it("shows how the answers fell with the live result view, the key marked in words", () => {
    render(<QuestionResultsView results={read()} />);
    const view = within(panel()).getByTestId("results-view");
    expect(view).toHaveAttribute("data-ink", "neutral");
    expect(within(view).getAllByTestId("result-correct")).toHaveLength(1);
    expect(within(view).getByText("Correct")).toBeInTheDocument();
    expect(panel()).toHaveTextContent(
      `The wrong answer chosen most: “${pulled.label}”, by 18 of 24 answers.`,
    );
  });

  it("says when the answers drawn are only the newest of them", () => {
    render(<QuestionResultsView results={{ ...read({ answers: 2400 }), choicesCounted: 2000 }} />);
    expect(panel()).toHaveTextContent("From the newest 2000 of 2400 answers.");
  });

  it("says a figure that could not be read, and a question that cannot be scored yet", () => {
    const { unmount } = render(<QuestionResultsView results={{ kind: "failed" }} />);
    expect(panel()).toHaveTextContent(RESULTS_FAILED);
    unmount();
    render(<QuestionResultsView results={{ kind: "incomplete" }} />);
    expect(panel()).toHaveTextContent("Results show once this question can be scored.");
  });

  it("never names the figures as they are called elsewhere", () => {
    const { container } = render(
      <QuestionResultsView
        results={read({ flags: { state: "checked", raised: ["does_not_separate"] } })}
      />,
    );
    expect(container.textContent).not.toMatch(/point-biserial|discrimination/i);
  });
});
