import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { formatSessionDate } from "@/components/live/report/formatDate";
import { CLASS_PAGE_FIXTURE_CLASS } from "@/lib/classes/classPageFixture";
import { findRetiredTerms } from "@/lib/copy/retiredTerms";
import { buildClassTrend, TREND_EMPTY_TEXT, type ClassTrend } from "@/lib/classes/trend";
import { TREND_FIXTURE, TREND_FIXTURE_ONE } from "@/lib/classes/trendFixture";
import { onLoadNotice } from "@/components/ui/testing/onLoadNotice";
import { ClassTrendSection } from "./ClassTrendSection";

const CLASS = CLASS_PAGE_FIXTURE_CLASS.id;
const TREND = buildClassTrend(TREND_FIXTURE, formatSessionDate);

const renderSection = (trend: ClassTrend | null = TREND) =>
  render(<ClassTrendSection classId={CLASS} trend={trend} />);

const section = () => screen.getByRole("region", { name: "Over time" });

describe("ClassTrendSection", () => {
  it("names the lowest step now above the rows", () => {
    renderSection();
    expect(within(section()).getByTestId("trend-lowest")).toHaveTextContent(
      "Lowest now: Prioritize Hypotheses, 58%",
    );
  });

  it("has one row per step with its first and latest figure and the change in words", () => {
    renderSection();
    const rows = within(section()).getAllByTestId("trend-step");
    expect(rows).toHaveLength(6);
    const prioritize = rows[2] as HTMLElement;
    expect(prioritize).toHaveTextContent("Prioritize Hypotheses");
    expect(prioritize).toHaveTextContent("First 64%, latest 58%");
    expect(prioritize).toHaveTextContent("Down 6 points since Oct 6, 2026");
    // Evaluate Outcomes' first figure is from three students: marked, and out of the change.
    const evaluate = rows[5] as HTMLElement;
    expect(evaluate).toHaveTextContent("First 40% (few answers), latest 70%");
    expect(evaluate).toHaveTextContent("Down 2 points since Oct 13, 2026");
  });

  it("draws each point in the one neutral ink, hidden from a screen reader, few answers outlined", () => {
    renderSection();
    const [recognize] = within(section()).getAllByTestId("trend-step");
    const chart = (recognize as HTMLElement).querySelector("[data-testid=trend-chart]");
    expect(chart).toHaveAttribute("aria-hidden", "true");
    const bars = [...(chart?.querySelectorAll("[data-testid=trend-bar]") ?? [])];
    expect(bars).toHaveLength(4);
    expect(bars.every((bar) => bar.className.includes("bg-chart-bar"))).toBe(true);
    expect((bars[3] as HTMLElement).style.transform).toBe("scaleY(0.74)");
    const evaluate = within(section()).getAllByTestId("trend-step")[5] as HTMLElement;
    const few = evaluate.querySelectorAll("[data-few=true]");
    expect(few).toHaveLength(1);
    expect((few[0] as HTMLElement).className).toContain("border-dashed");
    // No red or green anywhere in it.
    expect(section().innerHTML).not.toMatch(/(red|green|danger|success)-/);
  });

  it("puts every figure in a table a screen reader can walk, behind a disclosure", async () => {
    const user = userEvent.setup();
    renderSection();
    const summary = within(section()).getByText("Show the figures as a table");
    await user.click(summary);
    const table = within(section()).getByRole("table", {
      name: "Each clinical judgment step over time",
    });
    const headers = within(table)
      .getAllByRole("columnheader")
      .map((cell) => cell.textContent);
    expect(headers[0]).toBe("Clinical judgment step");
    expect(headers[1]).toContain("Fluid balance warm-up");
    expect(headers[3]).toContain("Assignment");
    expect(headers.at(-1)).toBe("Change");
    const row = within(table).getByRole("row", { name: /Prioritize Hypotheses/ });
    expect(
      within(row)
        .getAllByRole("cell")
        .map((cell) => cell.textContent),
    ).toEqual(["64%", "61%", "59%", "58%", "Down 6 points since Oct 6, 2026"]);
    const evaluate = within(table).getByRole("row", { name: /Evaluate Outcomes/ });
    expect(within(evaluate).getAllByRole("cell")[0]).toHaveTextContent("40% few answers");
    expect(within(evaluate).getAllByRole("cell")[2]).toHaveTextContent("Not asked");
  });

  it("lists the client needs categories weakest first, with those not covered said so", () => {
    renderSection();
    const table = within(section()).getByRole("table", { name: "By client needs category" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(9);
    expect(within(rows[0] as HTMLElement).getByRole("rowheader")).toHaveTextContent(
      "Pharmacological and Parenteral Therapies",
    );
    expect(rows[0]).toHaveTextContent("4054%");
    const care = within(table).getByRole("row", { name: /Basic Care and Comfort/ });
    expect(care).toHaveTextContent("Not covered yet");
  });

  it("offers the trend as a CSV beside the grid's", () => {
    renderSection();
    expect(within(section()).getByRole("link", { name: "Download over time CSV" })).toHaveAttribute(
      "href",
      `/author/classes/${CLASS}/progress/trend-csv`,
    );
  });

  it("says trends need two activities, and still shows the categories", () => {
    renderSection(buildClassTrend(TREND_FIXTURE_ONE, formatSessionDate));
    expect(within(section()).getByText(TREND_EMPTY_TEXT)).toBeInTheDocument();
    expect(within(section()).queryAllByTestId("trend-step")).toHaveLength(0);
    expect(within(section()).queryByTestId("trend-lowest")).toBeNull();
    expect(
      within(section()).getByRole("table", { name: "By client needs category" }),
    ).toBeInTheDocument();
  });

  it("says when the trend could not be read", () => {
    renderSection(null);
    expect(onLoadNotice(section())).toHaveTextContent(
      "The trend could not be loaded. Reload the page to try again.",
    );
    expect(within(section()).queryByRole("link")).toBeNull();
  });

  it("uses the interface's words", () => {
    const { container } = renderSection();
    expect(findRetiredTerms(container.textContent ?? "")).toEqual([]);
  });
});
