import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { BANNER_FIXTURE_NAMES, bannerFixture } from "@/lib/billing/bannerFixtures";
import { BillingBanner } from "./BillingBanner";

const region = () => screen.getByRole("region", { name: "Billing notice" });

describe("BillingBanner", () => {
  it("draws nothing without a banner", () => {
    const { container } = render(<BillingBanner banner={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("a trial ending, for the person who started the workspace: the date and Manage billing", () => {
    render(<BillingBanner banner={bannerFixture("trial-ending")} />);
    expect(region()).toHaveTextContent("Your free trial ends on 5 November 2026.");
    const link = screen.getByRole("link", { name: "Manage billing" });
    expect(link).toHaveAttribute("href", "/author/workspace#billing-heading");
  });

  it("a payment failed, for another teacher: who manages billing, and no link", () => {
    render(<BillingBanner banner={bannerFixture("payment-failed-colleague")} />);
    expect(region()).toHaveTextContent("Your last payment did not go through.");
    expect(region()).toHaveTextContent("The person who started your workspace manages billing.");
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("free access ended, for the person who started the workspace: the way to start again", () => {
    render(<BillingBanner banner={bannerFixture("access-ended")} />);
    expect(region()).toHaveTextContent("Your free access has ended.");
    expect(screen.getByRole("link", { name: "Start a free trial or subscribe" })).toBeVisible();
  });

  it("a semester pass ending, for the person who started the workspace: the days and Subscribe", () => {
    render(<BillingBanner banner={bannerFixture("semester-ending")} />);
    expect(region()).toHaveTextContent("Your semester pass ends in 3 days.");
    const link = screen.getByRole("link", { name: "Subscribe" });
    expect(link).toHaveAttribute("href", "/author/workspace#billing-heading");
  });

  it("a Program trial ending, for the person who started the workspace: an email to us", () => {
    render(<BillingBanner banner={bannerFixture("program-trial-ending")} />);
    expect(region()).toHaveTextContent("Your Program trial ends in 3 days.");
    const link = screen.getByRole("link", { name: "Contact us" });
    expect(link).toHaveAttribute("href", "mailto:support@learnursing.app");
  });

  it.each(["semester-ending-colleague", "program-trial-ending-colleague"] as const)(
    "%s: the same sentence, no link and no one to ask",
    (name) => {
      render(<BillingBanner banner={bannerFixture(name)} />);
      expect(region()).toHaveTextContent(/ends in 3 days\.$/);
      expect(screen.queryByRole("link")).toBeNull();
    },
  );

  it.each(BANNER_FIXTURE_NAMES)("%s: plain words, nothing the glossary rules out", (name) => {
    render(<BillingBanner banner={bannerFixture(name)} />);
    // "Semester pass" is what the owner sells (#663); "pass" alone never appears.
    const words = (region().textContent ?? "").replace(/semester pass/gi, "");
    expect(words).not.toMatch(
      /\b(org|organi[sz]ation|founder|member|seat|paywall|beta|grandfather\w*|pass|plan)\b/i,
    );
    // No emoji: every character is plain text.
    expect(region().textContent ?? "").not.toMatch(/\p{Extended_Pictographic}/u);
  });

  it.each([
    ["payment-failed", "alert"],
    ["payment-failed-colleague", "alert"],
    ["access-ended", "alert"],
    ["access-ended-colleague", "alert"],
    ["trial-ending", "status"],
    ["subscription-ending", "status"],
    ["semester-ending", "status"],
    ["program-trial-ending-colleague", "status"],
  ] as const)("%s takes the %s look, and is never a live region", (name, tone) => {
    render(<BillingBanner banner={bannerFixture(name)} />);
    expect(region()).toHaveAttribute("data-tone", tone);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
  });
});
