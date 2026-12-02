import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ITEM_TYPES, ITEM_TYPE_LABELS } from "@/lib/ngn/labels";
import { CJMM_STEP_LABELS } from "@/lib/ngn/types";
import { helpSectionId } from "@/lib/help/itemGuide";
import HelpIndex from "./page";
import InstructorGuide from "./instructor/page";
import ItemGuide from "./items/page";

describe("/help/items", () => {
  // #269: reads the app's own list, so a new item type cannot ship without a section here.
  it.each(ITEM_TYPES)("has a section for %s", (type) => {
    const { container } = render(<ItemGuide />);
    const section = container.querySelector(`section#${helpSectionId(type)}`);
    expect(section, `no section#${helpSectionId(type)}`).not.toBeNull();
    const heading = within(section as HTMLElement).getByRole("heading", { level: 3 });
    expect(heading).toHaveTextContent(ITEM_TYPE_LABELS[type]);
    expect(within(section as HTMLElement).getByText("How it is scored")).toBeInTheDocument();
    expect(within(section as HTMLElement).getByText("Tip")).toBeInTheDocument();
  });

  it("links to every item section from its contents list", () => {
    render(<ItemGuide />);
    const contents = screen.getByRole("navigation", { name: "On this page" });
    for (const type of ITEM_TYPES) {
      const link = within(contents).getByRole("link", { name: ITEM_TYPE_LABELS[type] });
      expect(link).toHaveAttribute("href", `#${helpSectionId(type)}`);
    }
  });

  // #563: the four sections are numbered, and the contents list names each before its entries.
  it("numbers its sections and lists each in its contents", () => {
    const { container } = render(<ItemGuide />);
    const contents = screen.getByRole("navigation", { name: "On this page" });
    const sections = [
      ["scoring", "Scoring models"],
      ["formats", "Question formats"],
      ["composites", "Case studies and Trend questions"],
      ["steps", "The six clinical judgment steps"],
    ] as const;
    sections.forEach(([id, title], index) => {
      const section = container.querySelector(`section#${id}`) as HTMLElement;
      expect(section, `no section#${id}`).not.toBeNull();
      expect(within(section).getAllByRole("heading", { level: 2 })[0]).toHaveTextContent(title);
      expect(section).toHaveTextContent(`0${index + 1}`);
      expect(within(contents).getByRole("link", { name: title })).toHaveAttribute("href", `#${id}`);
    });
    expect(screen.getAllByRole("heading", { level: 2 })).toHaveLength(sections.length);
    for (const id of ["case-study", "trend"]) {
      expect(contents.querySelector(`a[href="#${id}"]`), `no link to #${id}`).not.toBeNull();
    }
  });

  it("covers the case study, the Trend question and all six clinical judgment steps", () => {
    render(<ItemGuide />);
    expect(screen.getByRole("heading", { level: 3, name: "Case study" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 3, name: "Trend question" })).toBeInTheDocument();
    for (const [step, label] of Object.entries(CJMM_STEP_LABELS)) {
      expect(screen.getByRole("heading", { level: 3, name: `${step}. ${label}` })).toBeVisible();
    }
  });

  it("explains a drop-down rationale item's dyad and triad scoring", () => {
    const { container } = render(<ItemGuide />);
    const section = container.querySelector("section#dropdown-rationale") as HTMLElement;
    expect(section).toHaveTextContent(/1 point only if both are correct/);
    expect(section).toHaveTextContent(/Anchor wrong: 0/);
  });

  // #623: what Write a variant writes, what it never does, and the mark it leaves until confirmed.
  it("says what Write a variant writes, marks and waits for", () => {
    const { container } = render(<InstructorGuide />);
    const topic = container.querySelector("#write-variant") as HTMLElement;
    expect(within(topic).getByRole("heading", { level: 3 })).toHaveTextContent("Write a variant");
    for (const words of [
      /press Write a variant/,
      /same type, testing the same thing with a different client and presentation/,
      /The question you started from is never changed/,
      /same quiz and folder, with the same clinical judgment step, tags and scoring rule/,
      /which question it was written from/,
      /Answer key not confirmed and cannot be published until you check the key and press Confirm answer key/,
      /Opening or saving it never confirms it/,
      /Drafted with AI/,
      /Very close to the original/,
      /Not available for this type yet/,
      /a case study step has no variant/,
      /monthly AI allowance/,
    ]) {
      expect(topic).toHaveTextContent(words);
    }
  });

  it("gives every image alt text and its size", () => {
    render(<ItemGuide />);
    const images = screen.getAllByRole("img");
    expect(images.length).toBeGreaterThan(0);
    for (const image of images) {
      expect(image.getAttribute("alt")?.trim()).toBeTruthy();
      expect(Number(image.getAttribute("width"))).toBeGreaterThan(0);
      expect(Number(image.getAttribute("height"))).toBeGreaterThan(0);
    }
  });
});

describe("/help/instructor", () => {
  const SECTIONS = [
    ["sign-in", "Sign up and sign in"],
    ["banks", "Create a quiz"],
    ["ai-import", "Import questions with AI"],
    ["items", "Write questions"],
    ["classes", "Create a class and invite students"],
    ["assign", "Assign a quiz"],
    ["live", "Start a live session"],
    ["reports", "Read the reports"],
    ["practice", "Share a quiz for practice"],
  ] as const;

  it("walks from signing up to sharing a quiz for practice", () => {
    render(<InstructorGuide />);
    const headings = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(headings).toEqual(SECTIONS.map(([, title]) => title));
  });

  // Other pages link to these, so an id outlives a change of title (#416).
  it("keeps each section's anchor, and lists them all in its contents", () => {
    const { container } = render(<InstructorGuide />);
    const contents = screen.getByRole("navigation", { name: "On this page" });
    for (const [id, title] of SECTIONS) {
      const section = container.querySelector(`section#${id}`) as HTMLElement;
      expect(section, `no section#${id}`).not.toBeNull();
      expect(within(section).getByRole("heading", { level: 2 })).toHaveTextContent(title);
      expect(within(contents).getByRole("link", { name: title })).toHaveAttribute("href", `#${id}`);
    }
  });

  // #563: a button's name is set as interface text, and a colon stays outside it.
  it("sets each control's name as interface text", () => {
    render(<InstructorGuide />);
    const label = screen.getByText("Start your free trial");
    expect(label.tagName).toBe("STRONG");
    expect(label).toHaveClass("bg-surface-2", "font-ui");
    expect(screen.getByText("Ready")).toHaveTextContent(/^Ready$/);
  });

  it("gives each topic a screen might link to an anchor of its own", () => {
    const { container } = render(<InstructorGuide />);
    const topics = [...container.querySelectorAll("section [data-help-topic]")].map((el) => el.id);
    expect(topics).toEqual([
      "sign-up",
      "password",
      "colleagues",
      "folders",
      "ai-import-review",
      "ai-import-fix",
      "ai-import-finish",
      "ai-import-limits",
      "publish",
      "suggest-rationale",
      "write-variant",
      "history",
      "case-studies",
      "invite",
      "class-code",
      "time-zone",
      "class-progress",
      "class-trend",
      "remove",
      "assign-students",
      "assign-close",
      "reminders",
      "pacing",
      "live-results",
      "timer",
      "question-results",
      "practice-answers",
    ]);
    expect(new Set(topics).size).toBe(topics.length);
    for (const id of topics) {
      const topic = container.querySelector(`#${id}`) as HTMLElement;
      expect(within(topic).getByRole("heading", { level: 3 })).toBeInTheDocument();
    }
  });

  // #617: how each question did, and what the figures are called elsewhere, said once here only.
  it("says what each question's results mean, and names the figures once", () => {
    const { container } = render(<InstructorGuide />);
    const topic = container.querySelector("#question-results") as HTMLElement;
    expect(within(topic).getByRole("heading", { level: 3 })).toHaveTextContent(
      "How each question did",
    );
    for (const words of [
      "Needs a look",
      "Average",
      "Separation",
      "Most students got this right",
      "Few students got this right",
      "Did not separate stronger from weaker students",
      "A wrong answer was chosen more than the right one",
      "20 answers",
    ]) {
      expect(topic).toHaveTextContent(words);
    }
    const text = container.textContent ?? "";
    expect(text.match(/point-biserial/gi)).toHaveLength(1);
    expect(text.match(/discrimination/gi)).toHaveLength(1);
  });

  // #349: what AI import does, and what it will not do, in a teacher's words.
  it("says what AI import reads, flags and leaves out", () => {
    const { container } = render(<InstructorGuide />);
    const section = container.querySelector("section#ai-import") as HTMLElement;
    for (const words of [
      /PDF, Word \.docx, Markdown or text/,
      /never writes an answer or a rationale/,
      /no real patient information/,
      /Needs an answer/,
      /Needs a fix/,
      /Not importable/,
      /Pictures are not imported/,
      /one monthly AI allowance for importing and drafting/,
      /press Suggest a rationale/,
      /An import flags a missing answer or rationale/,
      /uploaded files are deleted/,
    ]) {
      expect(section).toHaveTextContent(words);
    }
    expect(within(section).getByRole("img")).toHaveAttribute(
      "alt",
      expect.stringMatching(/review/i),
    );
  });

  // #622: what Suggest a rationale does, and what it will not do.
  it("says what Suggest a rationale drafts, keeps and marks", () => {
    const { container } = render(<InstructorGuide />);
    const topic = container.querySelector("#suggest-rationale") as HTMLElement;
    expect(within(topic).getByRole("heading", { level: 3 })).toHaveTextContent(
      "Suggest a rationale",
    );
    for (const words of [
      /answer is marked and saved/,
      /beside the Rationale box/,
      /explains the answer you set and never changes it/,
      /If it cannot explain your answer, it says so instead/,
      /Use, Edit and Dismiss/,
      /Use all takes every one/,
      /fills only empty boxes/,
      /Nothing is saved until you press Save/,
      /marked Drafted with AI\. Students never see the mark/,
      /monthly AI allowance/,
    ]) {
      expect(topic).toHaveTextContent(words);
    }
  });

  it("gives every image alt text and its size", () => {
    render(<InstructorGuide />);
    for (const image of screen.getAllByRole("img")) {
      expect(image.getAttribute("alt")?.trim()).toBeTruthy();
      expect(Number(image.getAttribute("width"))).toBeGreaterThan(0);
    }
  });
});

describe("/help", () => {
  // #563: a contents page, the two guides as numbered entries with a line each.
  it("lists the two guides as numbered entries", () => {
    render(<HelpIndex />);
    expect(screen.getByRole("heading", { level: 1, name: "Using LeaRN" })).toBeInTheDocument();
    const [list] = screen.getAllByRole("list");
    const entries = within(list as HTMLElement).getAllByRole("listitem");
    expect(entries).toHaveLength(2);
    expect(entries[0]).toHaveTextContent(/^01Teacher guideQuizzes, questions/);
    expect(entries[1]).toHaveTextContent(/^02Question guideEvery question format/);
  });

  it("links to both guides and has a paragraph for students", () => {
    render(<HelpIndex />);
    expect(screen.getByRole("link", { name: "Teacher guide" })).toHaveAttribute(
      "href",
      "/help/instructor",
    );
    expect(screen.getByRole("link", { name: "Question guide" })).toHaveAttribute(
      "href",
      "/help/items",
    );
    expect(screen.getByRole("heading", { level: 2, name: "For students" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Join" })).toHaveAttribute("href", "/join");
    expect(screen.getByRole("link", { name: "create an account" })).toHaveAttribute(
      "href",
      "/sign-up",
    );
    for (const id of [
      "students",
      "students-live",
      "students-class",
      "students-results",
      "students-review",
    ]) {
      expect(document.getElementById(id), `no #${id}`).not.toBeNull();
    }
  });

  it("says what Review is, in the glossary's words (#628)", () => {
    render(<HelpIndex />);
    const review = document.getElementById("students-review");
    expect(review).toHaveTextContent("Review");
    expect(review).toHaveTextContent("1, 3, 7 and 14 days");
    expect(review).toHaveTextContent("Learned");
    expect(review).toHaveTextContent("never graded");
  });
});
