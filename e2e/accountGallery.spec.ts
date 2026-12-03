import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

// The account page's sections (#702) for each kind of account, from `/gallery/account` (no
// database), so it runs against every preview. Screens go to test-results/screenshots at 375, 768
// and 1280: the sections stacked on a phone, the side navigation beside them from 1024px.
const ACCOUNTS = [
  ["owner", ["Profile", "Sign-in and security", "Email", "Your data", "Workspace"], true],
  ["teacher", ["Profile", "Sign-in and security", "Email", "Your data", "Workspace"], false],
  ["student", ["Profile", "Sign-in and security", "Email", "Your data"], false],
  ["demo", ["Profile", "Sign-in and security", "Email", "Your data", "Workspace"], false],
  // #704: a sign-in email change waiting for both links, and an account with no password.
  ["email-pending", ["Profile", "Sign-in and security", "Email", "Your data"], false],
  ["no-password", ["Profile", "Sign-in and security", "Email", "Your data"], false],
] as const;

for (const [account, sections, billing] of ACCOUNTS) {
  test(`the account page, ${account}: sections, navigation, accessibility and a screen`, async ({
    page,
  }, testInfo) => {
    await page.goto(`/gallery/account?account=${account}`);
    const demo = page.getByTestId("account-demo");
    await page.evaluate(() => document.fonts.ready);

    await expect(demo.getByRole("heading", { level: 1, name: "Your account" })).toBeVisible();
    await expect(demo.getByRole("heading", { level: 2 })).toHaveText([...sections]);
    await expect(demo.getByRole("link", { name: "Billing", exact: true })).toHaveCount(
      billing ? 1 : 0,
    );

    const nav = demo.getByRole("navigation", { name: "Settings" });
    const wide = (page.viewportSize()?.width ?? 0) >= 1024;
    if (wide) {
      await expect(nav.getByRole("link")).toHaveText([...sections]);
    } else {
      // On a phone and a tablet the sections stack, with no side navigation.
      await expect(nav).toBeHidden();
    }

    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations).toEqual([]);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);

    await demo.screenshot({
      path: `test-results/screenshots/${testInfo.project.name}/account-${account}.png`,
    });
  });
}
