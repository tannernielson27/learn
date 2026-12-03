import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

// The workspace page's Billing section (#519) in each state, from the gallery's fixtures: no
// database and no Stripe, so it runs in CI (which has no Stripe keys) and against every preview.
// Screens go to test-results/screenshots at 375, 768 and 1280, as the signed-in specs' do.
const STATES = [
  ["free", "This workspace has free access. There is nothing to pay.", null],
  ["trial", "Your free trial ends on 3 November 2026.", "Manage billing"],
  ["trial-cancelled", "Your subscription will not start when it ends.", "Manage billing"],
  ["active", "Your plan: Team plan, for up to 5 teachers.", "Manage billing"],
  ["active-individual", "Your plan: Individual plan, for 1 teacher.", "Manage billing"],
  ["ending", "Your subscription ends on 3 December 2026.", "Manage billing"],
  ["payment-failed", "A payment did not go through.", "Manage billing"],
  ["start-trial", "Both start with a 7-day free trial", "Start your free trial"],
  ["subscribe", "Choose a plan to subscribe.", "Subscribe"],
  ["semester", "Semester pass, ends 30 April.", null],
  ["semester-individual", "Your plan: Individual plan, for 1 teacher.", null],
  ["program", "Program, through 31 August 2027, up to 40 teachers.", null],
  ["program-trial", "Program trial, ends 2 January 2027, up to 15 teachers.", null],
  ["colleague", "The person who started this workspace manages billing.", null],
  ["not-configured", "This workspace does not have a subscription.", null],
] as const;

for (const [state, text, button] of STATES) {
  test(`the Billing section, ${state}: layout, accessibility and a screen`, async ({
    page,
  }, testInfo) => {
    await page.goto(`/gallery/billing?state=${state}`);
    const demo = page.getByTestId("billing-demo");
    await expect(demo).toHaveAttribute("data-hydrated", "true");
    await page.evaluate(() => document.fonts.ready);

    const section = demo.getByRole("region", { name: "Billing" });
    await expect(section).toContainText(text);
    if (button) {
      const control = section.getByRole("button", { name: button, exact: true });
      await expect(control).toBeVisible();
      expect((await control.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    } else {
      await expect(section.getByRole("button")).toHaveCount(0);
    }
    await expect(section).not.toContainText(
      /beta|grandfather|founder|member|seat|10 teachers|\$39\.99 a month for up to 10/i,
    );
    // Only a workspace on a semester pass is told of one; no state names its price.
    if (!state.startsWith("semester")) await expect(section).not.toContainText(/semester/i);
    await expect(section).not.toContainText(/\$69|\$199/);

    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations).toEqual([]);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);

    await demo.screenshot({
      path: `test-results/screenshots/${testInfo.project.name}/billing-${state}.png`,
    });
  });
}

// The plan picker (#661): two radio groups, yearly first, the saving said, keyboard operable.
for (const state of ["start-trial", "subscribe"] as const) {
  test(`the plan picker, ${state}: radio groups, yearly first, the saving, the keyboard`, async ({
    page,
  }) => {
    await page.goto(`/gallery/billing?state=${state}`);
    const demo = page.getByTestId("billing-demo");
    await expect(demo).toHaveAttribute("data-hydrated", "true");
    const plans = demo.getByRole("group", { name: "Plan" });
    const cadences = demo.getByRole("group", { name: "How often to pay" });
    await expect(plans.getByRole("radio")).toHaveCount(2);
    await expect(cadences.getByRole("radio", { name: "Yearly" })).toBeChecked();
    await expect(cadences.getByRole("radio", { name: "Yearly" })).toHaveAccessibleDescription(
      "$129 a year. You save $50.88 a year.",
    );
    for (const radio of await demo.getByRole("radio").all()) {
      expect(
        (await radio.locator("xpath=ancestor::label").boundingBox())?.height ?? 0,
      ).toBeGreaterThanOrEqual(44);
    }

    await plans.getByRole("radio", { name: "Individual plan" }).focus();
    await page.keyboard.press("ArrowDown");
    await expect(plans.getByRole("radio", { name: "Team plan" })).toBeChecked();
    await expect(cadences.getByRole("radio", { name: "Yearly" })).toHaveAccessibleDescription(
      "$399 a year. You save $80.88 a year.",
    );
    await page.keyboard.press("Tab");
    await expect(cadences.getByRole("radio", { name: "Yearly" })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(cadences.getByRole("radio", { name: "Monthly" })).toBeChecked();
    await expect(plans.getByRole("radio", { name: "Team plan" })).toHaveAccessibleDescription(
      "Up to 5 teachers. $39.99 a month.",
    );
    await expect(demo).not.toContainText(/semester|program/i);
  });
}

test("a refused press reads as one sentence, announced, and the button comes back", async ({
  page,
}) => {
  await page.goto("/gallery/billing?state=start-trial");
  const demo = page.getByTestId("billing-demo");
  await expect(demo).toHaveAttribute("data-hydrated", "true");
  await demo.getByRole("button", { name: "Start your free trial" }).click();
  // The refusal is announced; the section's own state above it is not a live region.
  await expect(demo.getByRole("alert").filter({ hasText: "Not in the gallery." })).toHaveText(
    "Not in the gallery.",
  );
  await expect(demo.getByRole("button", { name: "Start your free trial" })).toBeEnabled();
});

// Have a code? (#663): closed, quiet, no price; opened, one labelled field and one button, and
// the answer read out as one sentence.
test("Have a code? opens to one field and one button, and reads its answer out", async ({
  page,
}) => {
  await page.goto("/gallery/billing?state=start-trial");
  const demo = page.getByTestId("billing-demo");
  await expect(demo).toHaveAttribute("data-hydrated", "true");
  const section = demo.getByRole("region", { name: "Billing" });
  const summary = section.getByText("Have a code?", { exact: true });
  await expect(summary).toBeVisible();
  await expect(section.getByLabel("Code", { exact: true })).toBeHidden();
  expect((await summary.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);

  await summary.click();
  const field = section.getByLabel("Code", { exact: true });
  await expect(field).toBeVisible();
  await field.fill("SEM-7K3M-9QRT-2VWX");
  const use = section.getByRole("button", { name: "Use code", exact: true });
  expect((await use.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await use.click();
  await expect(section.getByRole("alert")).toHaveText("Not in the gallery.");
  await expect(section).not.toContainText(/\$69|\$199|semester/i);

  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
});
