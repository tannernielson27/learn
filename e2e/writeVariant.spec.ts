import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { FAKE_DRAFT_VARIANT } from "../src/lib/ai/fakeClaude";
import { FIXTURES } from "../src/lib/ngn/fixtures";
import { wireText, bytesOf } from "./bytes";
import { publishOpenItem } from "./authoringHelpers";
import { seedQuiz } from "./seedQuiz";
import { signInAsInstructorInEmptyOrg, updateAsAdmin } from "./signIn";

// #623: Write a variant, end to end with the fake Claude client (playwright.config.ts turns
// AI_DRAFT_ENABLED and AI_IMPORT_FAKE on for these runs). A teacher publishes a multiple choice
// question, writes a variant of it from the More menu, sees the variant marked Answer key not
// confirmed and linked to its source, is refused Publish, confirms the key, and publishes, by
// keyboard. Then the bytes a student's phone is handed carry none of the variant's marks, with the
// author's own page as the control that the grep can see them. Needs the local Supabase stack; CI
// runs it in the `auth-e2e` job.
test.skip(process.env.E2E_AUTH !== "1", "set E2E_AUTH=1 with the local Supabase stack running");

const STEM = "Variant demo: a client after a hip replacement is newly restless. What first?";

/** The variant's marks and words, which only an author's response may hold. */
const VARIANT_MARKERS = [
  "answer_key_confirmed",
  "variant_of",
  "Answer key not confirmed",
  "Written from",
  "Very close to the original",
  "Drafted with AI",
] as const;

function keyedQuestion(): string {
  const item = {
    ...FIXTURES.multiple_choice.canonical,
    id: "variant-demo-1",
    stem: { kind: "markdown", value: STEM },
  };
  return JSON.stringify({ format: "learn.v1", items: [item] });
}

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
}

/** Presses a control from the keyboard: focus, then Enter. */
async function press(page: Page, name: string) {
  const control = page.getByRole("button", { name, exact: true });
  await control.focus();
  await expect(control).toBeFocused();
  await page.keyboard.press("Enter");
}

const stemBox = (page: Page) => page.getByRole("textbox", { name: "Question stem", exact: true });

/** A published multiple choice question in a quiz of a workspace of its own, with AI on. */
async function openPublishedQuestion(
  page: Page,
  request: Parameters<typeof seedQuiz>[1],
  label: string,
) {
  // orgs.ai_import_enabled governs drafting too (ADR 0018 decision 2); a new workspace starts
  // with it off, and drafting says "AI is off".
  const orgId = await signInAsInstructorInEmptyOrg(page, request, label);
  await updateAsAdmin(request, "orgs", `id=eq.${orgId}`, { ai_import_enabled: true });
  await page.goto("/author");
  await page.getByRole("textbox", { name: "Quiz name" }).fill(`Variant ${label} ${Date.now()}`);
  await page.getByRole("button", { name: "Create quiz" }).click();
  // Wait for the quiz's own address, or seedQuiz reads "author" as the quiz id.
  await expect(page).toHaveURL(/\/author\/banks\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const quizPath = new URL(page.url()).pathname;
  await seedQuiz(page, request, keyedQuestion());
  await page.getByRole("list", { name: "Questions" }).getByRole("link", { name: STEM }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Edit question" })).toBeVisible();
  await publishOpenItem(page);
  return { quizPath, sourcePath: new URL(page.url()).pathname };
}

/** Write a variant from the More menu, by keyboard, and land on the new question. */
async function writeVariant(page: Page, sourcePath: string) {
  await press(page, "More");
  await press(page, "Write a variant");
  await expect(page).not.toHaveURL(sourcePath, { timeout: 30_000 });
  await expect(page).toHaveURL(/\/author\/items\/[0-9a-f-]{36}$/);
  await expect(stemBox(page)).toHaveValue(FAKE_DRAFT_VARIANT.draft.stem);
  return new URL(page.url()).pathname;
}

test("a teacher writes a variant, sees its mark, confirms the key and publishes", async ({
  page,
  request,
}, testInfo) => {
  test.slow();
  const { sourcePath } = await openPublishedQuestion(page, request, testInfo.project.name);
  const variantPath = await writeVariant(page, sourcePath);

  // The variant is a draft, marked, linked to its source, with the AI's rationale marked drafted.
  const panel = page.getByRole("region", { name: "Variant", exact: true });
  await expect(panel.getByText("Answer key not confirmed", { exact: true })).toBeVisible();
  await expect(panel.getByText("Drafted with AI", { exact: true })).toBeVisible();
  await expect(panel.getByRole("link", { name: STEM })).toHaveAttribute("href", sourcePath);
  await expect(page.getByRole("textbox", { name: "Rationale", exact: true })).toHaveValue(
    FAKE_DRAFT_VARIANT.draft.rationale,
  );
  // Suggest a rationale waits for a confirmed key (ADR 0018 decision 9).
  await expect(page.getByRole("button", { name: "Suggest a rationale", exact: true })).toHaveCount(
    0,
  );
  await expectNoAxeViolations(page);
  await page.screenshot({
    path: `test-results/screenshots/${testInfo.project.name}/write-variant.png`,
    fullPage: true,
  });

  // Publish is refused while the key is not confirmed, and says why.
  await press(page, "Publish");
  await expect(page.getByText(/press Confirm answer key/).first()).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Published." })).toHaveCount(0);

  // Saving never confirms it.
  await press(page, "Save draft");
  await expect(page.getByRole("status").filter({ hasText: "Draft saved." })).toBeVisible();
  await page.goto(variantPath);
  await expect(panel.getByText("Answer key not confirmed", { exact: true })).toBeVisible();

  // Confirm answer key: one deliberate press, then Publish works.
  await press(page, "Confirm answer key");
  await expect(panel.getByRole("status")).toContainText("Answer key confirmed.");
  await expect(panel.getByText("Answer key not confirmed", { exact: true })).toHaveCount(0);
  await expectNoAxeViolations(page);
  await page.screenshot({
    path: `test-results/screenshots/${testInfo.project.name}/write-variant-confirmed.png`,
    fullPage: true,
  });
  await expect(
    page.getByRole("button", { name: "Suggest a rationale", exact: true }),
  ).toBeVisible();
  await publishOpenItem(page);

  // The original lists the variant written from it.
  await page.goto(sourcePath);
  await expect(
    page
      .getByRole("region", { name: "Variant", exact: true })
      .getByRole("link", { name: FAKE_DRAFT_VARIANT.draft.stem.slice(0, 60) }),
  ).toHaveAttribute("href", variantPath);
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

test("a student's phone is handed none of a variant's marks, before or after the reveal", async ({
  browser,
  page,
  request,
}, testInfo) => {
  test.skip(testInfo.project.name !== "phone-375", "the response bytes do not depend on viewport");
  test.setTimeout(180_000);
  const { quizPath, sourcePath } = await openPublishedQuestion(page, request, "variant-bytes");
  const variantPath = await writeVariant(page, sourcePath);

  // The control: the author's own page carries the marks, so the greps below can match them.
  const author = await bytesOf(page.context(), variantPath);
  expect(author).toContain("Answer key not confirmed");
  expect(author).toContain("Written from");

  await page.getByRole("button", { name: "Confirm answer key", exact: true }).click();
  await expect(page.getByText("Answer key confirmed.", { exact: false })).toBeVisible();
  await publishOpenItem(page);

  // Archive the original, so the room runs the variant alone.
  await page.goto(sourcePath);
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("button", { name: "Archive question", exact: true }).click();
  await expect(page.getByText("Archived. Restore it to edit.", { exact: true })).toBeVisible();

  await page.goto(quizPath);
  await page.getByRole("button", { name: "Start a live session", exact: true }).click();
  await expect(page).toHaveURL(/\/live\/[0-9a-f-]{36}$/);
  const code = (await page.getByTestId("join-code").innerText()).replace(/\s/g, "");

  const phone = await phoneFor(browser, new URL(page.url()).origin);
  const context = phone.context();
  const joinPage = await bytesOf(context, `/join/${code}`);
  for (const marker of VARIANT_MARKERS) expect(joinPage).not.toContain(marker);
  await phone.goto(`/join/${code}`);
  await phone.getByRole("textbox", { name: "Display name", exact: true }).fill("Ada Brennan");
  await phone.getByRole("button", { name: "Join", exact: true }).click();
  await expect(phone).toHaveURL(/\/play\/[0-9a-f-]{36}$/);
  const playPath = new URL(phone.url()).pathname;
  await expect(page.getByTestId("present-count")).toHaveText("1 phone connected", {
    timeout: 15_000,
  });
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect(phone.getByText(FAKE_DRAFT_VARIANT.draft.stem)).toBeVisible({ timeout: 15_000 });

  const before = await bytesOf(context, playPath);
  for (const marker of VARIANT_MARKERS) expect(before).not.toContain(marker);

  // After the reveal the student reads the variant's rationale, and still no mark.
  await page.getByRole("button", { name: "Show answer", exact: true }).click();
  // The phone did not answer, so its reveal is RevealedItem's "did not answer" view.
  await expect(phone.getByText("You did not answer this question.", { exact: true })).toBeVisible({
    timeout: 15_000,
  });
  const view = await context.request.post("/api/live/view", {
    headers: { "content-type": "application/json" },
    data: "{}",
  });
  expect(view.status()).toBe(200);
  const after = wireText(await view.text());
  expect(after).toContain(FAKE_DRAFT_VARIANT.draft.rationale);
  for (const marker of VARIANT_MARKERS) expect(after).not.toContain(marker);
  const played = await bytesOf(context, playPath);
  for (const marker of VARIANT_MARKERS) expect(played).not.toContain(marker);
});
