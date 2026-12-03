import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

// The author pages' billing banner (#522) in each state, from the gallery's fixtures: no database
// and no Stripe, so it runs in CI (which has no Stripe keys) and against every preview. Screens go
// to test-results/screenshots at 375, 768 and 1280, as the Billing section's do.
const STATES = [
  ["trial-ending", "Your free trial ends on 5 November 2026.", "Manage billing"],
  ["trial-ending-colleague", "The person who started your workspace manages billing.", null],
  ["payment-failed", "Your last payment did not go through.", "Manage billing"],
  ["payment-failed-colleague", "The person who started your workspace manages billing.", null],
  ["subscription-ending", "Your subscription ends on 8 November 2026.", "Manage billing"],
  ["access-ended", "Your free access has ended.", "Start a free trial or subscribe"],
  ["access-ended-colleague", "The person who started your workspace manages billing.", null],
  [
    "not-subscribed",
    "Your workspace is read-only until it has a subscription.",
    "Start a free trial or subscribe",
  ],
  ["not-subscribed-colleague", "The person who started your workspace manages billing.", null],
  ["subscription-ended", "Your subscription has ended.", "Subscribe"],
  ["subscription-ended-colleague", "The person who started your workspace manages billing.", null],
  // #665: a semester pass or a Program trial in its last 7 days.
  ["semester-ending", "Your semester pass ends in 3 days.", "Subscribe"],
  ["semester-ending-colleague", "Your semester pass ends in 3 days.", null],
  ["program-trial-ending", "Your Program trial ends in 3 days.", "Contact us"],
  ["program-trial-ending-colleague", "Your Program trial ends in 3 days.", null],
] as const;

const HREF: Record<string, string> = { "Contact us": "mailto:support@learnursing.app" };

for (const [state, text, link] of STATES) {
  test(`the billing banner, ${state}: layout, accessibility and a screen`, async ({
    page,
  }, testInfo) => {
    await page.goto(`/gallery/billing-banner?state=${state}`);
    const demo = page.getByTestId("billing-banner-demo");
    await page.evaluate(() => document.fonts.ready);

    const banner = demo.getByRole("region", { name: "Billing notice" });
    await expect(banner).toContainText(text);
    if (link) {
      const control = banner.getByRole("link", { name: link, exact: true });
      await expect(control).toHaveAttribute(
        "href",
        HREF[link] ?? "/author/workspace#billing-heading",
      );
      expect((await control.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      // Reachable from the keyboard.
      await control.focus();
      await expect(control).toBeFocused();
    } else {
      await expect(banner.getByRole("link")).toHaveCount(0);
    }
    // "Semester pass" is what the owner sells (#663); "pass" alone never appears.
    const words = ((await banner.textContent()) ?? "").replace(/semester pass/gi, "");
    expect(words).not.toMatch(
      /\b(org|organi[sz]ation|founder|member|seat|paywall|beta|grandfather\w*|pass|plan)\b/i,
    );

    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations).toEqual([]);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);

    await demo.screenshot({
      path: `test-results/screenshots/${testInfo.project.name}/billing-banner-${state}.png`,
    });
  });
}
