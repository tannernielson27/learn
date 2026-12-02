import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

// The class page's header and tabs, from the gallery's fixture (no database), so the layout has
// a baseline at every viewport. Needs no stack, so it runs against every preview.
const TABS = [
  ["overview", "Overview"],
  ["students", "Students"],
  ["progress", "Progress"],
  ["sessions", "Live sessions"],
  ["assignments", "Assignments"],
  ["settings", "Settings"],
] as const;

for (const [tab, label] of TABS) {
  test(`the class page's ${label} tab: layout, accessibility and its baseline`, async ({
    page,
  }) => {
    await page.goto(tab === "overview" ? "/gallery/class-page" : `/gallery/class-page?tab=${tab}`);
    const demo = page.getByTestId("class-page-demo");
    await expect(demo).toHaveAttribute("data-hydrated", "true");
    await page.evaluate(() => document.fonts.ready);

    await expect(
      demo.getByRole("heading", { level: 1, name: "NUR 310 Adult Health, Fall", exact: true }),
    ).toBeVisible();
    await expect(demo.getByTestId("class-code")).toHaveText("HK7M-2QPW");
    const nav = demo.getByRole("navigation", { name: "Class views", exact: true });
    const current = nav.locator("a[aria-current]");
    await expect(current).toHaveCount(1);
    await expect(current).toHaveText(label);
    await expect(current).toHaveAttribute("aria-current", "page");

    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations).toEqual([]);
    // The tabs scroll inside their own row on a phone; the page never scrolls sideways.
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);

    await expect(demo).toHaveScreenshot(`class-page-${tab}.png`);
  });
}

test("the class page's tabs are reached with Tab and show where focus is", async ({ page }) => {
  await page.goto("/gallery/class-page?tab=students");
  await expect(page.getByTestId("class-page-demo")).toHaveAttribute("data-hydrated", "true");
  const nav = page.getByRole("navigation", { name: "Class views", exact: true });
  const overview = nav.getByRole("link", { name: "Overview", exact: true });
  await overview.focus();
  await page.keyboard.press("Tab");
  const students = nav.getByRole("link", { name: "Students", exact: true });
  await expect(students).toBeFocused();
  const outline = await students.evaluate((element) => getComputedStyle(element).outlineStyle);
  expect(outline).toBe("solid");
  // Every tab is a full tap target.
  for (const link of await nav.getByRole("link").all()) {
    expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
});

// On a phone the real page's bar and padding put the header about 150px down, and every tab
// switch is a page load that starts at the top. The header has to leave the tabs and the open
// tab's first heading on that first screen, so it is measured from its own top: the gallery's
// chrome above it is not the real page's.
const PHONE_FIRST_SCREEN = 700 - 150;

for (const [tab, label] of TABS) {
  test(`on a phone, the ${label} tab's heading is on the first screen`, async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "phone-375", "the budget is for a phone");
    await page.goto(tab === "overview" ? "/gallery/class-page" : `/gallery/class-page?tab=${tab}`);
    const demo = page.getByTestId("class-page-demo");
    await expect(demo).toHaveAttribute("data-hydrated", "true");
    await page.evaluate(() => document.fonts.ready);

    const top = (await demo.locator("header").boundingBox())?.y ?? 0;
    const nav = await demo.getByRole("navigation", { name: "Class views" }).boundingBox();
    const heading = await demo.getByRole("heading", { level: 2 }).first().boundingBox();
    expect((nav?.y ?? Infinity) + (nav?.height ?? 0) - top).toBeLessThan(PHONE_FIRST_SCREEN);
    expect((heading?.y ?? Infinity) + (heading?.height ?? 0) - top).toBeLessThan(
      PHONE_FIRST_SCREEN,
    );
  });
}

test("the Progress tab's grid scrolls inside its own region and every cell says its value", async ({
  page,
}) => {
  await page.goto("/gallery/class-page?tab=progress&sort=overall");
  const demo = page.getByTestId("class-page-demo");
  await expect(demo).toHaveAttribute("data-hydrated", "true");
  const grid = demo.getByRole("region", { name: "Progress by student", exact: true });
  await expect(grid.getByRole("rowheader").first()).toHaveText("Kai Ortiz");
  for (const cell of await grid.getByTestId("progress-cell").all()) {
    expect((await cell.innerText()).trim()).not.toBe("");
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
});

test("a student's progress: layout, accessibility and its baseline", async ({ page }) => {
  await page.goto("/gallery/class-student");
  const demo = page.getByTestId("class-student-demo");
  await page.evaluate(() => document.fonts.ready);
  await expect(
    demo.getByRole("heading", { level: 1, name: "Kai Ortiz", exact: true }),
  ).toBeVisible();
  await expect(demo.getByRole("region", { name: "Weakest first", exact: true })).toBeVisible();
  await expect(demo.getByTestId("timeline-result")).toHaveCount(6);

  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );

  await expect(demo).toHaveScreenshot("class-student.png");
});

// #619: the class over time, from the gallery's fixture: the lowest step named, a row per step,
// every figure again in a table opened from the keyboard, and the categories weakest first.
test("the Progress tab's Over time section: keyboard, accessibility and its baseline", async ({
  page,
}) => {
  await page.goto("/gallery/class-page?tab=progress");
  const demo = page.getByTestId("class-page-demo");
  await expect(demo).toHaveAttribute("data-hydrated", "true");
  await page.evaluate(() => document.fonts.ready);

  const trend = demo.getByRole("region", { name: "Over time", exact: true });
  await expect(trend.getByTestId("trend-lowest")).toHaveText(
    "Lowest now: Prioritize Hypotheses, 58%",
  );
  await expect(trend.getByTestId("trend-step")).toHaveCount(6);
  await expect(trend.getByTestId("trend-step").nth(2)).toContainText("First 64%, latest 58%");
  await expect(
    trend.getByRole("link", { name: "Download over time CSV", exact: true }),
  ).toHaveAttribute("href", /\/progress\/trend-csv$/);

  // The table opens from the keyboard and reads the same figures.
  const summary = trend.getByText("Show the figures as a table", { exact: true });
  await summary.focus();
  await page.keyboard.press("Enter");
  const table = trend.getByRole("table", {
    name: "Each clinical judgment step over time",
    exact: true,
  });
  await expect(table).toBeVisible();
  await expect(
    table.getByRole("row", { name: /Prioritize Hypotheses/ }).getByRole("cell"),
  ).toHaveText(["64%", "61%", "59%", "58%", "Down 6 points since Oct 6, 2026"]);

  const categories = trend.getByRole("table", { name: "By client needs category", exact: true });
  await expect(categories.getByRole("row")).toHaveCount(10);
  await expect(categories.getByRole("row", { name: /Basic Care and Comfort/ })).toContainText(
    "Not covered yet",
  );

  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );

  await expect(trend).toHaveScreenshot("class-page-trend.png");
});
