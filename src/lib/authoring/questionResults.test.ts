import { describe, expect, it } from "vitest";
import { distributionFor } from "@/lib/live/results";
import { FIXTURES } from "@/lib/ngn/fixtures";
import {
  MIN_ANSWERS_FOR_FIGURES,
  type QuestionStats,
  type Separation,
} from "@/lib/ngn/questionStats";
import { itemSchema, type Item } from "@/lib/ngn/schemas";
import {
  FLAG_WORDS,
  NO_ANSWERS_YET,
  answersLabel,
  averageText,
  earlierAnswersLine,
  figuresNeedLine,
  flagLines,
  mostChosenWrong,
  mostChosenWrongLine,
  needsALook,
  panelStateOf,
  rowResult,
  rowResultText,
  separationFigure,
  separationSentence,
  splitChoices,
  usesText,
} from "./questionResults";

const mc = itemSchema.parse(FIXTURES.multiple_choice.canonical) as Item & {
  type: "multiple_choice";
};

function stats(over: Partial<QuestionStats> = {}): QuestionStats {
  return {
    itemId: mc.id,
    answers: 24,
    uses: 2,
    earlierAnswers: 0,
    unusableAnswers: 0,
    duplicateAnswers: 0,
    howHard: { state: "measured", value: 0.625 },
    split: { full: 15, partial: 0, none: 9 },
    separation: { state: "measured", value: 0.42, usesCounted: 2, answersCounted: 24 },
    choices: { state: "not_read" },
    flags: { state: "checked", raised: [] },
    ...over,
  };
}

describe("the words for each flag", () => {
  it("says each flag in plain words, as the issue wrote them", () => {
    expect(FLAG_WORDS).toEqual({
      too_easy: "Most students got this right",
      too_hard: "Few students got this right",
      does_not_separate: "Did not separate stronger from weaker students",
      wrong_answer_ahead: "A wrong answer was chosen more than the right one",
    });
  });

  it("lists each raised flag once, and a backwards separation as not separating", () => {
    const raised = stats({
      flags: {
        state: "checked",
        raised: ["too_hard", "does_not_separate", "separates_backwards", "wrong_answer_ahead"],
      },
    });
    expect(flagLines(raised)).toEqual([
      "Few students got this right",
      "Did not separate stronger from weaker students",
      "A wrong answer was chosen more than the right one",
    ]);
    expect(needsALook(raised)).toBe(true);
  });

  it("raises nothing before there are enough answers, and nothing when no flag is raised", () => {
    const few = stats({ flags: { state: "not_enough_answers", answers: 3, needed: 20 } });
    expect(flagLines(few)).toEqual([]);
    expect(needsALook(few)).toBe(false);
    expect(needsALook(stats())).toBe(false);
  });
});

describe("a question's row on the quiz page", () => {
  it("gives the answer count, the average as a whole percent of points, and the flags", () => {
    const row = rowResult(stats({ flags: { state: "checked", raised: ["too_easy"] } }));
    expect(row).toEqual({
      answers: 24,
      average: 63,
      flags: ["Most students got this right"],
    });
    expect(rowResultText(row)).toBe("24 answers · Average 63%");
  });

  it("says a question nobody has answered has no answers", () => {
    const row = rowResult(stats({ answers: 0, howHard: { state: "no_answers" } }));
    expect(row.average).toBeNull();
    expect(rowResultText(row)).toBe("No answers yet");
  });

  it("counts one answer in the singular", () => {
    expect(answersLabel(1)).toBe("1 answer");
    expect(answersLabel(0)).toBe("0 answers");
    expect(rowResultText({ answers: 1, average: 100, flags: [] })).toBe("1 answer · Average 100%");
  });
});

describe("the figures in words", () => {
  it("says the average, or that there is none", () => {
    expect(averageText({ state: "measured", value: 0.5 })).toBe("50%");
    expect(averageText({ state: "no_answers" })).toBe("No answers");
  });

  it("says how many uses, in the interface's words", () => {
    expect(usesText(1)).toBe("1 live session or assignment");
    expect(usesText(3)).toBe("3 live sessions and assignments");
  });

  it("writes separation to two places, with a real minus sign", () => {
    expect(separationFigure(0.4234)).toBe("0.42");
    expect(separationFigure(-0.125)).toBe("−0.13");
    expect(separationFigure(0)).toBe("0.00");
  });

  it.each<[Separation, RegExp]>([
    [{ state: "measured", value: 0.45, usesCounted: 1, answersCounted: 20 }, /clearly better/],
    [{ state: "measured", value: 0.2, usesCounted: 1, answersCounted: 20 }, /a little better/],
    [{ state: "measured", value: 0.05, usesCounted: 1, answersCounted: 20 }, /about as well/],
    [{ state: "measured", value: -0.2, usesCounted: 1, answersCounted: 20 }, /did worse/],
    [{ state: "same_score" }, /Every answer scored the same/],
    [{ state: "no_comparison" }, /enough students who also answered/],
  ])("says what separation %j means in one sentence", (separation, words) => {
    const sentence = separationSentence(separation);
    expect(sentence).toMatch(words);
    expect(sentence.trim().split(/(?<=\.)\s/)).toHaveLength(1);
  });

  it("says, before 20 answers, that the figure needs them", () => {
    expect(separationSentence({ state: "not_enough_answers", answers: 3, needed: 20 })).toBe(
      "Figures need 20 answers. This question has 3.",
    );
  });

  it("says the split of full, partial and no marks as choices to draw as bars", () => {
    expect(splitChoices({ full: 10, partial: 4, none: 6 })).toEqual([
      { id: "full", label: "Full marks", count: 10, correct: false },
      { id: "partial", label: "Partial marks", count: 4, correct: false },
      { id: "none", label: "No marks", count: 6, correct: false },
    ]);
  });
});

describe("the panel's lines", () => {
  it("says how many answers the figures need, and how many there are", () => {
    expect(figuresNeedLine(7)).toBe(
      `Figures need ${MIN_ANSWERS_FOR_FIGURES} answers. This question has 7.`,
    );
  });

  it("says earlier answers are not counted, only when there are some", () => {
    expect(earlierAnswersLine(0)).toBeNull();
    expect(earlierAnswersLine(1)).toBe(
      "1 earlier answer, from before the answer key changed, is not counted.",
    );
    expect(earlierAnswersLine(5)).toBe(
      "5 earlier answers, from before the answer key changed, are not counted.",
    );
  });

  it("is empty with no answers of either kind", () => {
    expect(NO_ANSWERS_YET).toBe(
      "No answers yet. Results appear after a live session ends or an assignment closes.",
    );
    expect(panelStateOf(stats({ answers: 0, howHard: { state: "no_answers" } })).kind).toBe(
      "empty",
    );
  });

  it("is the under-20 state with a few answers, or only earlier ones", () => {
    expect(
      panelStateOf(
        stats({ answers: 7, separation: { state: "not_enough_answers", answers: 7, needed: 20 } }),
      ).kind,
    ).toBe("few");
    expect(
      panelStateOf(stats({ answers: 0, earlierAnswers: 3, howHard: { state: "no_answers" } })).kind,
    ).toBe("few");
  });

  it("shows every figure from 20 answers on", () => {
    expect(panelStateOf(stats({ answers: MIN_ANSWERS_FOR_FIGURES })).kind).toBe("full");
  });
});

describe("the wrong answer that pulled most", () => {
  const key = mc.answerKey.correctOptionId;
  const others = mc.content.options.filter((option) => option.id !== key);

  it("names the wrong option chosen most, with its count in words", () => {
    const pulled = others[0]!;
    const responses = [
      ...Array.from({ length: 5 }, () => ({ type: "multiple_choice", optionId: key })),
      ...Array.from({ length: 8 }, () => ({ type: "multiple_choice", optionId: pulled.id })),
      { type: "multiple_choice", optionId: others[1]!.id },
    ];
    const found = mostChosenWrong(distributionFor(mc, responses));
    expect(found).toEqual({ label: pulled.label, group: null, count: 8, total: 14 });
    expect(mostChosenWrongLine(found!)).toBe(
      `The wrong answer chosen most: “${pulled.label}”, by 8 of 14 answers.`,
    );
  });

  it("is nothing when no wrong answer was chosen", () => {
    expect(
      mostChosenWrong(distributionFor(mc, [{ type: "multiple_choice", optionId: key }])),
    ).toBeNull();
  });

  it("names the group a wrong choice sits in for a question with blanks, rows or slots", () => {
    for (const fixture of [
      FIXTURES.dropdown_cloze,
      FIXTURES.matrix_multiple_choice,
      FIXTURES.bowtie,
      FIXTURES.dropdown_rationale,
    ]) {
      const item = itemSchema.parse(fixture.canonical) as Item;
      const responses = fixture.cases.map((sample) => sample.response);
      const found = mostChosenWrong(distributionFor(item, responses));
      if (found) {
        expect(found.group).not.toBeNull();
        expect(mostChosenWrongLine(found)).toContain(`(${found.group})`);
      }
    }
  });

  it("is nothing for an ordered response, which counts positions, not options", () => {
    const order = itemSchema.parse(FIXTURES.ordered_response.canonical) as Item;
    const responses = FIXTURES.ordered_response.cases.map((sample) => sample.response);
    expect(mostChosenWrong(distributionFor(order, responses))).toBeNull();
  });
});
