import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { FAKE_DRAFT_RATIONALE } from "../src/lib/ai/fakeClaude";
import { FIXTURES } from "../src/lib/ngn/fixtures";
import { wireText, bytesOf } from "./bytes";
import { publishOpenItem } from "./authoringHelpers";
import { seedQuiz } from "./seedQuiz";
import { signInAsInstructorInEmptyOrg, updateAsAdmin } from "./signIn";

// #622: Suggest a rationale, end to end with the fake Claude client (playwright.config.ts turns
// AI_DRAFT_ENABLED and AI_IMPORT_FAKE on for these runs). A teacher opens a keyed select-all
// question with no rationale, asks, dismisses, asks again, uses all, saves and publishes, by
// keyboard; the mark shows on the question and in its history. Then the bytes a student's phone is
// handed carry no mark, with the author's own page as the control that the grep can see one.
// Needs the local Supabase stack; CI runs it in the `auth-e2e` job.
test.skip(process.env.E2E_AUTH !== "1", "set E2E_AUTH=1 with the local Supabase stack running");

const STEM = "Suggest demo: which findings show the pneumonia is getting worse?";

/** The marks' wire names and words, which only an author's response may hold. */
const MARK_MARKERS = ["ai_drafted", '"drafted":', "Drafted with AI"] as const;

function keyedWithoutRationale(): string {
  const item = {
    ...FIXTURES.multiple_response.canonical,
    id: "suggest-demo-1",
    stem: { kind: "markdown", value: STEM },
    rationale: {},
  };
  return JSON.stringify({ format: "learn.v1", items: [item] });
}

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
}

const rationaleBox = (page: Page) => page.getByRole("textbox", { name: "Rationale", exact: true });
const suggestion = (page: Page) =>
  page.getByRole("group", { name: "Suggestion for Rationale", exact: true });

/** Presses a control from the keyboard: focus, then Enter. */
async function press(page: Page, name: string) {
  const control = page.getByRole("button", { name, exact: true });
  await control.focus();
  await expect(control).toBeFocused();
  await page.keyboard.press("Enter");
}

async function openSeededQuestion(
  page: Page,
  request: Parameters<typeof seedQuiz>[1],
  label: string,
) {
  // A workspace of its own with AI on (orgs.ai_import_enabled governs drafting too, ADR 0018
  // decision 2); a new workspace starts with it off, and drafting says "AI is off".
  const orgId = await signInAsInstructorInEmptyOrg(page, request, label);
  await updateAsAdmin(request, "orgs", `id=eq.${orgId}`, { ai_import_enabled: true });
  await page.goto("/author");
  await page.getByRole("textbox", { name: "Quiz name" }).fill(`Suggest ${label} ${Date.now()}`);
  await page.getByRole("button", { name: "Create quiz" }).click();
  // The workspace's own h1 is visible before the redirect lands; wait for the quiz's address, or
  // seedQuiz reads "author" as the quiz id.
  await expect(page).toHaveURL(/\/author\/banks\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const quizPath = new URL(page.url()).pathname;
  await seedQuiz(page, request, keyedWithoutRationale());
  await page.getByRole("list", { name: "Questions" }).getByRole("link", { name: STEM }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Edit question" })).toBeVisible();
  return { quizPath, itemPath: new URL(page.url()).pathname };
}

test("a teacher suggests, dismisses, uses all, saves and publishes by keyboard", async ({
  page,
  request,
}, testInfo) => {
  test.slow();
  const { itemPath } = await openSeededQuestion(page, request, testInfo.project.name);
  await expect(rationaleBox(page)).toHaveValue("");

  // Ask: the suggestion waits beside the box, and the box is still empty.
  await press(page, "Suggest a rationale");
  await expect(suggestion(page)).toContainText(FAKE_DRAFT_RATIONALE.general);
  await expect(rationaleBox(page)).toHaveValue("");
  await expectNoAxeViolations(page);
  await page.screenshot({
    path: `test-results/screenshots/${testInfo.project.name}/suggest-rationale.png`,
    fullPage: true,
  });

  // Dismiss leaves the form as it was, with focus on the box.
  await press(page, "Dismiss suggestion for Rationale");
  await expect(suggestion(page)).toHaveCount(0);
  await expect(rationaleBox(page)).toHaveValue("");
  await expect(rationaleBox(page)).toBeFocused();
  await expect(page.getByText("Unsaved changes", { exact: true })).toHaveCount(0);

  // Ask again, and Use all.
  await press(page, "Suggest a rationale");
  await expect(suggestion(page)).toBeVisible();
  await press(page, "Use all");
  await expect(rationaleBox(page)).toHaveValue(FAKE_DRAFT_RATIONALE.general);
  await expect(page.getByText("Drafted with AI", { exact: true })).toBeVisible();
  await expectNoAxeViolations(page);
  await page.screenshot({
    path: `test-results/screenshots/${testInfo.project.name}/suggest-rationale-used.png`,
    fullPage: true,
  });

  // Nothing is saved until Save, nothing published until Publish.
  await press(page, "Save draft");
  await expect(page.getByRole("status").filter({ hasText: "Draft saved." })).toBeVisible();
  await publishOpenItem(page);

  // The mark is kept with the question, and with the version it was published as.
  await page.goto(itemPath);
  await expect(rationaleBox(page)).toHaveValue(FAKE_DRAFT_RATIONALE.general);
  await expect(page.getByText("Drafted with AI", { exact: true })).toBeVisible();
  const history = page.getByRole("region", { name: "History", exact: true });
  await history.getByRole("button", { name: "History", exact: true }).click();
  await history
    .getByRole("list", { name: "Published versions" })
    .getByRole("button", { name: /^Version 1 / })
    .click();
  await expect(history.getByRole("region", { name: "Version 1", exact: true })).toContainText(
    "Drafted with AI",
  );
});

async function phoneFor(browser: Browser, origin: string): Promise<Page> {
  const context = await browser.newContext({
    baseURL: origin,
    viewport: { width: 375, height: 812 },
    isMobile: true,
    hasTouch: true,
    reducedMotion: "reduce",
  });
  return context.newPage();
}

test("a student's phone is handed no Drafted with AI mark, before or after the reveal", async ({
  browser,
  page,
  request,
}, testInfo) => {
  test.skip(testInfo.project.name !== "phone-375", "the response bytes do not depend on viewport");
  test.setTimeout(180_000);
  const { quizPath, itemPath } = await openSeededQuestion(page, request, "suggest-bytes");
  await page.getByRole("button", { name: "Suggest a rationale", exact: true }).click();
  await page.getByRole("button", { name: "Use all", exact: true }).click();
  await publishOpenItem(page);

  // The control: the author's own page carries the mark, so the greps below can match one.
  const author = await bytesOf(page.context(), itemPath);
  expect(author).toContain('"drafted":');
  expect(author).toContain("rationale.general");

  await page.goto(quizPath);
  await page.getByRole("button", { name: "Start a live session", exact: true }).click();
  await expect(page).toHaveURL(/\/live\/[0-9a-f-]{36}$/);
  const code = (await page.getByTestId("join-code").innerText()).replace(/\s/g, "");

  const phone = await phoneFor(browser, new URL(page.url()).origin);
  const context = phone.context();
  const joinPage = await bytesOf(context, `/join/${code}`);
  for (const marker of MARK_MARKERS) expect(joinPage).not.toContain(marker);
  await phone.goto(`/join/${code}`);
  await phone.getByRole("textbox", { name: "Display name", exact: true }).fill("Ada Brennan");
  await phone.getByRole("button", { name: "Join", exact: true }).click();
  await expect(phone).toHaveURL(/\/play\/[0-9a-f-]{36}$/);
  const playPath = new URL(phone.url()).pathname;
  await expect(page.getByTestId("present-count")).toHaveText("1 phone connected", {
    timeout: 15_000,
  });
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect(phone.getByText(STEM)).toBeVisible({ timeout: 15_000 });

  const before = await bytesOf(context, playPath);
  for (const marker of MARK_MARKERS) expect(before).not.toContain(marker);

  // After the reveal the student reads the teacher's rationale, and still no mark.
  await page.getByRole("button", { name: "Show answer", exact: true }).click();
  // The phone did not answer, so its reveal is RevealedItem's "did not answer" view (with the
  // rationale beneath), not the Score aside a phone that answered gets.
  await expect(phone.getByText("You did not answer this question.", { exact: true })).toBeVisible({
    timeout: 15_000,
  });
  const view = await context.request.post("/api/live/view", {
    headers: { "content-type": "application/json" },
    data: "{}",
  });
  expect(view.status()).toBe(200);
  const after = wireText(await view.text());
  expect(after).toContain(FAKE_DRAFT_RATIONALE.general);
  for (const marker of MARK_MARKERS) expect(after).not.toContain(marker);
  const played = await bytesOf(context, playPath);
  for (const marker of MARK_MARKERS) expect(played).not.toContain(marker);
});
