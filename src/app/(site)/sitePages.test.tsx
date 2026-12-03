import { render, screen, within } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Landing } from "@/components/landing/Landing";
import { findRetiredTerms } from "@/lib/copy/retiredTerms";
import {
  OFFER_CADENCES,
  OFFER_DESCRIPTION,
  OFFER_SUMMARY,
  OFFER_TIERS,
  OFFER_TRIAL,
  OFFER_TRIAL_TERMS,
  annualSaving,
  formatAmount,
} from "@/lib/site/offer";

const readLandingEntry = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth/visitor", () => ({ readLandingEntry }));
// The landing page's join code form posts to a Server Action that redirects.
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));

import SiteLayout from "./layout";
import PricingPage, { metadata as pricingMetadata } from "./pricing/page";
import PrivacyPage, { metadata as privacyMetadata } from "./privacy/page";
import TermsPage, { metadata as termsMetadata } from "./terms/page";

const VISITOR = {
  href: "/sign-up",
  label: "Start your free trial",
  also: { href: "/sign-in", label: "Sign in" },
};

/** Words the glossary keeps out of billing copy (docs/glossary.md, ADR 0016). */
const BILLING_WORDS = /\b(?:plan|plans|plan tier|paywall|seat|seats|upgrade|founder|org)\b/i;
const EMOJI = /\p{Extended_Pictographic}/u;

function expectGlossaryWording(html: string) {
  expect(findRetiredTerms(html)).toEqual([]);
  const text = document.body.textContent ?? "";
  expect(text).not.toMatch(BILLING_WORDS);
  expect(text).not.toMatch(EMOJI);
  // The text is a draft for the owner and counsel, but the page carries no draft banner.
  expect(html).not.toMatch(/\bdraft\b(?! questions?| from)/i);
}

describe("the public pages' layout (#522)", () => {
  it("draws the wordmark home, Pricing and Sign in, and the site footer", () => {
    render(
      <SiteLayout>
        <p>Page</p>
      </SiteLayout>,
    );
    const header = screen.getByRole("banner");
    expect(within(header).getByRole("link", { name: "LeaRN" })).toHaveAttribute("href", "/");
    const site = within(header).getByRole("navigation", { name: "Site" });
    expect(
      within(site)
        .getAllByRole("link")
        .map((link) => [link.textContent, link.getAttribute("href")]),
    ).toEqual([
      ["Pricing", "/pricing"],
      ["Sign in", "/sign-in"],
    ]);
    expect(screen.getByRole("contentinfo")).toHaveTextContent("Every patient shown in LeaRN");
  });
});

describe("/pricing (#522, #667)", () => {
  beforeEach(() => {
    readLandingEntry.mockReset();
    readLandingEntry.mockResolvedValue(VISITOR);
  });

  function card(name: string) {
    return screen.getByRole("region", { name });
  }

  it("shows Individual and Team, each with its teachers, both prices and the free trial", async () => {
    render(await PricingPage());
    expect(
      screen.getByRole("heading", { level: 1, name: "One teacher or a whole team." }),
    ).toBeInTheDocument();

    const individual = card("Individual");
    expect(individual).toHaveTextContent("1 teacher");
    expect(individual).toHaveTextContent("$129 a year");
    expect(individual).toHaveTextContent("$14.99 a month");
    expect(individual).toHaveTextContent("Save $50.88 a year");
    expect(individual).toHaveTextContent("7-day free trial");

    const team = card("Team");
    expect(team).toHaveTextContent("Up to 5 teachers");
    expect(team).toHaveTextContent("$399 a year");
    expect(team).toHaveTextContent("$39.99 a month");
    expect(team).toHaveTextContent("Save $80.88 a year");
    expect(team).toHaveTextContent("7-day free trial");

    const text = document.body.textContent ?? "";
    expect(text).toContain("Free for students");
    expect(text).toContain("Cancel any time from Manage billing");
  });

  it("offers annual or monthly as a radio group, annual chosen first", async () => {
    render(await PricingPage());
    const group = screen.getByRole("group", { name: "Pay" });
    const radios = within(group).getAllByRole("radio");
    expect(radios.map((radio) => radio.getAttribute("value"))).toEqual(["year", "month"]);
    expect(within(group).getByRole("radio", { name: "Annual" })).toBeChecked();
    expect(within(group).getByRole("radio", { name: "Monthly" })).not.toBeChecked();
    // Native radios sharing one name: arrow keys move the choice with no script at all.
    expect(new Set(radios.map((radio) => radio.getAttribute("name")))).toEqual(
      new Set(["cadence"]),
    );
    // In the markup, each annual price comes before its monthly one.
    const cadences = Array.from(document.querySelectorAll("[data-cadence]")).map((el) =>
      el.getAttribute("data-cadence"),
    );
    expect(cadences).toEqual(["year", "month", "year", "month"]);
  });

  it("has a card for nursing programs with no price and a way to ask", async () => {
    render(await PricingPage());
    const program = card("For nursing programs");
    expect(program).not.toHaveTextContent("$");
    expect(program).toHaveTextContent(/whole nursing program/);
    expect(program).toHaveTextContent(/as many teachers as we agree/);
    expect(program).toHaveTextContent(/invoice/);
    expect(program).toHaveTextContent(/purchase orders/);
    expect(program).toHaveTextContent("free 30-day trial");
    expect(within(program).getByRole("link", { name: "Contact us" })).toHaveAttribute(
      "href",
      "mailto:support@learnursing.app",
    );
  });

  it("never mentions a semester pass, on the page or in its metadata", async () => {
    render(await PricingPage());
    expect(document.body.textContent).not.toMatch(/semester/i);
    expect(String(pricingMetadata.description)).not.toMatch(/semester/i);
  });

  it("offers a visitor the free trial, and a signed-in teacher their quizzes", async () => {
    const { unmount } = render(await PricingPage());
    expect(screen.getAllByRole("link", { name: "Start your free trial" })).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Start your free trial" })).toHaveAttribute(
      "href",
      "/sign-up",
    );
    unmount();

    readLandingEntry.mockResolvedValue({ href: "/author", label: "Go to your quizzes" });
    render(await PricingPage());
    expect(screen.queryByRole("link", { name: "Start your free trial" })).toBeNull();
    expect(screen.getByRole("link", { name: "Go to your quizzes" })).toHaveAttribute(
      "href",
      "/author",
    );
  });

  it("says what the free trial commits to right under its button, and only there", async () => {
    const { unmount } = render(await PricingPage());
    const button = screen.getByRole("link", { name: "Start your free trial" });
    expect(button).toHaveAccessibleDescription(OFFER_TRIAL_TERMS);
    // The terms follow the button directly, before the list of what a subscription covers.
    const terms = screen.getByText(OFFER_TRIAL_TERMS);
    expect(terms.previousElementSibling).toBe(button);
    expect(terms.parentElement?.nextElementSibling?.tagName).toBe("UL");
    unmount();

    readLandingEntry.mockResolvedValue({ href: "/author", label: "Go to your quizzes" });
    render(await PricingPage());
    expect(screen.getByRole("link", { name: "Go to your quizzes" })).not.toHaveAttribute(
      "aria-describedby",
    );
    expect(screen.queryByText(OFFER_TRIAL_TERMS)).toBeNull();
  });

  it("answers five short questions, schools among them", async () => {
    render(await PricingPage());
    const faq = screen.getByRole("region", { name: "Common questions" });
    const questions = within(faq)
      .getAllByRole("term")
      .map((term) => term.textContent);
    expect(questions).toEqual([
      "Do students pay?",
      "What happens after the free trial?",
      "How do I cancel?",
      "What happens if the subscription ends?",
      "Can a school pay for a program?",
    ]);
    expect(within(faq).getByRole("link", { name: "support@learnursing.app" })).toHaveAttribute(
      "href",
      "mailto:support@learnursing.app",
    );
    expect(faq).toHaveTextContent(/no refunds for part of a month/);
    expect(faq).toHaveTextContent(/read-only for teachers/);
  });

  it("uses the glossary's words and names the tab", async () => {
    const page = await PricingPage();
    render(page);
    expectGlossaryWording(renderToStaticMarkup(page));
    expect(pricingMetadata.title).toBe("Pricing");
    expect(pricingMetadata.description).toBe(OFFER_DESCRIPTION);
  });
});

describe("the offer's facts, one source for every public page (#563, #667)", () => {
  beforeEach(() => {
    readLandingEntry.mockReset();
    readLandingEntry.mockResolvedValue(VISITOR);
  });

  function pageText(): string {
    return (document.body.textContent ?? "").replace(/\s+/g, " ");
  }

  const AMOUNTS = OFFER_TIERS.flatMap((tier) => [
    ...OFFER_CADENCES.map((cadence) => formatAmount(tier.amounts[cadence])),
    formatAmount(annualSaving(tier)),
  ]);

  // #670: the landing page names no price; /pricing shows every fact, and the landing links to it.
  it("shows the prices, trial and teacher limits on /pricing, and none of them on the landing page", async () => {
    const facts = [...AMOUNTS, OFFER_TRIAL, ...OFFER_TIERS.map((tier) => tier.teacherLine)];

    const landing = render(<Landing entry={VISITOR} />);
    const landingText = pageText();
    for (const fact of [...AMOUNTS, OFFER_TRIAL, OFFER_SUMMARY]) {
      expect(landingText).not.toContain(fact);
    }
    expect(landingText).not.toContain("Up to 5 teachers");
    expect(screen.getAllByRole("link", { name: "Pricing" })[0]).toHaveAttribute("href", "/pricing");
    landing.unmount();

    render(await PricingPage());
    const pricingText = pageText();
    for (const fact of [...facts, "Free for students"]) expect(pricingText).toContain(fact);
  });

  it("matches the terms, whose approved words are not built from it", () => {
    render(<TermsPage />);
    const subscription = screen.getByRole("region", { name: "Subscription and free trial" });
    expect(subscription).not.toHaveTextContent("$39.99 a month for up to 10 teachers");
    for (const tier of OFFER_TIERS) {
      expect(subscription).toHaveTextContent(
        `costs ${formatAmount(tier.amounts.month)} a month or ${formatAmount(tier.amounts.year)} a year`,
      );
    }
    expect(subscription).toHaveTextContent("An Individual subscription is for one teacher");
    expect(subscription).toHaveTextContent("A Team subscription is for up to 5 teachers");
    expect(subscription).toHaveTextContent(/nursing program.*agreement or invoice/);
    expect(subscription).toHaveTextContent(`A new subscription starts with a ${OFFER_TRIAL}.`);
    expect(subscription).toHaveTextContent(/You enter a card at checkout/);
    expect(subscription).not.toHaveTextContent(/semester/i);

    const workspaces = screen.getByRole("region", { name: "Workspaces" });
    expect(workspaces).not.toHaveTextContent("up to 10 teachers");
    expect(workspaces).toHaveTextContent("a Team workspace can be shared by up to 5 teachers");
  });

  it("never prints an amount the module does not hold", async () => {
    render(await PricingPage());
    const prices = pageText().match(/\$\d+(?:\.\d{2})?/g) ?? [];
    expect(new Set(prices)).toEqual(new Set(AMOUNTS));
  });
});

describe("the legal pages' layout (#563)", () => {
  it.each([
    ["/terms", TermsPage],
    ["/privacy", PrivacyPage],
  ])("%s lists every section in its contents, numbered, linking to each", (_path, Page) => {
    render(<Page />);
    const sections = screen.getAllByRole("heading", { level: 2 });
    const contents = screen.getByRole("navigation", { name: "Contents" });
    const links = within(contents).getAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual(
      sections.map(
        (heading, index) => `${String(index + 1).padStart(2, "0")}${heading.textContent}`,
      ),
    );
    for (const [index, link] of links.entries()) {
      const id = link.getAttribute("href")?.slice(1) ?? "";
      expect(document.getElementById(id)).toContainElement(sections[index] ?? null);
    }
    // The section numbers are drawn for the eye; a screen reader hears each heading once.
    expect(links[0]?.querySelector("[aria-hidden='true']")).toHaveTextContent("01");
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });
});

describe("/terms (#522)", () => {
  it("has a section headed Refunds that says there are none for part of a month", () => {
    render(<TermsPage />);
    const refunds = screen.getByRole("region", { name: "Refunds" });
    expect(refunds).toHaveTextContent(/no.*refunds or credits for part of a month/i);
  });

  it("is governed by Utah law, in the courts of Utah County", () => {
    render(<TermsPage />);
    const law = screen.getByRole("region", { name: "Governing law" });
    expect(law).toHaveTextContent("governed by the laws of the State of Utah");
    expect(law).toHaveTextContent("Utah County, Utah");
    expect(document.body.textContent).not.toMatch(/arbitrat/i);
  });

  it("covers everything the issue asks for, each under its own h2", () => {
    render(<TermsPage />);
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
      "Who we are",
      "Who can use LeaRN",
      "Your account",
      "Workspaces",
      "Subscription and free trial",
      "Cancellation",
      "Refunds",
      "Price changes",
      "Acceptable use",
      "Your content",
      "AI import and AI drafting",
      "Educational use only",
      "Availability and warranties",
      "Limitation of liability",
      "Ending your use",
      "Changes to these terms",
      "Governing law",
      "Contact",
    ]);
    const text = document.body.textContent ?? "";
    expect(text).toContain("18 or older");
    expect(text).toContain("$14.99");
    expect(text).toContain("$39.99");
    expect(text).toContain("7-day free trial");
    expect(text).toContain("NCLEX and NCLEX-RN are registered trademarks of NCSBN");
    expect(text).toContain("12 months");
    expect(text).toMatch(/real patient information or protected health information/);
  });

  it("dates itself, names who runs LeaRN, and uses the glossary's words", () => {
    const page = <TermsPage />;
    render(page);
    expect(screen.getByText(/^Last updated/)).toHaveTextContent("Last updated 3 December 2026");
    expect(
      screen.getByText(/operated by Tanner Nielson, a sole proprietor doing business as LeaRN/),
    ).toBeInTheDocument();
    expectGlossaryWording(renderToStaticMarkup(page));
    expect(termsMetadata.title).toBe("Terms of Service");
  });
});

describe("/privacy (#522)", () => {
  it.each([
    "Supabase",
    "Vercel",
    "Stripe",
    "Resend",
    "Sentry",
    "Anthropic",
    "Cloudflare",
    "GitHub",
  ])("names %s among the service providers", (name) => {
    render(<PrivacyPage />);
    const providers = screen.getByRole("region", { name: "Who we share it with" });
    expect(
      within(providers)
        .getAllByRole("term")
        .map((term) => term.textContent),
    ).toContain(name);
  });

  it("says what it does not do, and claims no certification", () => {
    render(<PrivacyPage />);
    const text = document.body.textContent ?? "";
    expect(text).toContain("We do not sell personal data");
    expect(text).toContain("There are no advertising, analytics or tracking cookies.");
    expect(text).toContain("does not claim HIPAA compliance");
    expect(text).not.toMatch(/SOC ?2|HIPAA[- ]compliant|certified/i);
  });

  it("has the sections schools and the issue ask for", () => {
    render(<PrivacyPage />);
    const headings = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    for (const heading of [
      "What we collect",
      "How we use it",
      "Who can see your data in LeaRN",
      "Who we share it with",
      "How long we keep it, and deleting it",
      "Security",
      "Adults only",
      "No real patient data",
      "For schools",
      "Accessibility",
      "Changes to this policy",
      "Contact",
    ]) {
      expect(headings).toContain(heading);
    }
    expect(screen.getByRole("region", { name: "For schools" })).toHaveTextContent(
      /data privacy agreement/,
    );
    expect(screen.getByRole("region", { name: "Accessibility" })).toHaveTextContent("WCAG 2.1 AA");
  });

  it("dates itself and uses the glossary's words", () => {
    const page = <PrivacyPage />;
    render(page);
    expect(screen.getByText(/^Last updated/)).toHaveTextContent("Last updated 3 November 2026");
    expectGlossaryWording(renderToStaticMarkup(page));
    expect(privacyMetadata.title).toBe("Privacy Policy");
  });
});
