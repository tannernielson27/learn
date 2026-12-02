import AxeBuilder from "@axe-core/playwright";
import {
  expect,
  test,
  type APIRequestContext,
  type Browser,
  type Locator,
  type Page,
  type TestInfo,
} from "@playwright/test";
import { FIXTURES } from "../src/lib/ngn/fixtures";
import { itemSchema, type Item } from "../src/lib/ngn/schemas";
import { scoreSubmission } from "../src/lib/ngn/submit";
import { toItemRow } from "../src/lib/supabase/itemRows";
import { bytesOf, wireText } from "./bytes";
import { insertAsAdmin, rpcAsAdmin, selectAsAdmin, signInAsInstructorInEmptyOrg } from "./signIn";

// #617: a teacher sees on the quiz page which questions need a look, and opens one to see why. A
// quiz of the teacher's own, in a workspace of their own, holds two published multiple choice
// questions; one ended live session of 24 guests, who join through `join_session` and answer
// each question while the room is on it through `record_session_response`, the submit route's own
// writer (points, max points, the response and the key it was scored with). On the hard question
// 20 of 24 chose the same wrong answer, so it is flagged; the other is not.
// Then: filter to Needs a look by keyboard, open the question, read the wrong answer that pulled
// most; a teacher of another workspace gets not-found for it; and the bytes a phone is handed in
// a live session of the same quiz carry none of it, while the teacher's own page does (the
// control). Needs the local Supabase stack; CI runs it in the `auth-e2e` job.
test.skip(process.env.E2E_AUTH !== "1", "set E2E_AUTH=1 with the local Supabase stack running");

const ANSWERERS = 24;
/** Of the 24, how many chose the key on each question. */
const HARD_RIGHT = 4;
const FINE_RIGHT = 14;

/** Only the Results panel and the quiz page's rows say these; a phone's bytes must not. */
const RESULT_MARKERS = [
  "Needs a look",
  "Separation",
  "How the answers fell",
  "Few students got this right",
  "The wrong answer chosen most",
] as const;

type Mc = Item & { type: "multiple_choice" };

function question(stamp: string, label: string, stem: string): Mc {
  return itemSchema.parse({
    ...FIXTURES.multiple_choice.canonical,
    id: `results_e2e_${stamp}_${label}`.replace(/[^A-Za-z0-9_]/g, "_"),
    stem: { kind: "markdown", value: stem },
  }) as Mc;
}

interface Seeded {
  bankId: string;
  hardId: string;
  fineId: string;
  hard: Mc;
  fine: Mc;
  hardStem: string;
  fineStem: string;
  pulledLabel: string;
}

/** A quiz of this teacher's own with two published questions. Fictional content. */
async function seedQuiz(request: APIRequestContext, orgId: string, stamp: string): Promise<Seeded> {
  const bank = await insertAsAdmin<{ id: string }>(request, "item_banks", {
    org_id: orgId,
    name: `Results e2e ${stamp}`,
  });
  const hardStem = `Results ${stamp}: which finding is reported to the provider first?`;
  const fineStem = `Results ${stamp}: which action does the nurse take next?`;
  const hard = question(stamp, "hard", hardStem);
  const fine = question(stamp, "fine", fineStem);
  // One at a time, so the hard question is first in the quiz's order and a live session opens on it.
  const insert = (item: Mc) =>
    insertAsAdmin<{ id: string }>(request, "items", {
      org_id: orgId,
      bank_id: bank.id,
      status: "published",
      ...toItemRow(item),
    });
  const hardRow = await insert(hard);
  const fineRow = await insert(fine);
  const pulled = hard.content.options.find(
    (option) => option.id !== hard.answerKey.correctOptionId,
  );
  if (!pulled) throw new Error("the fixture has one option");
  return {
    bankId: bank.id,
    hardId: hardRow.id,
    fineId: fineRow.id,
    hard,
    fine,
    hardStem,
    fineStem,
    pulledLabel: pulled.label,
  };
}

/** Where the room is, read with the local secret key. */
async function roomOf(request: APIRequestContext, sessionId: string) {
  const [room] = await selectAsAdmin<{
    status: string;
    current_position: number | null;
    reveal: boolean;
  }>(request, "sessions", `id=eq.${sessionId}&select=status,current_position,reveal`);
  return room;
}

/**
 * Starts a live session of the quiz from its page, lets `ANSWERERS` guests join through
 * `join_session`, and has each answer both questions while the room is on them, through
 * `record_session_response`: the function the submit route writes with, with the score
 * `scoreSubmission` gives and the key it was scored with. Then ends it from the live session page.
 */
async function endedSession(page: Page, request: APIRequestContext, seeded: Seeded): Promise<void> {
  await page.goto(`/author/banks/${seeded.bankId}`);
  await page.getByRole("button", { name: "Start a live session", exact: true }).click();
  await expect(page).toHaveURL(/\/live\/[0-9a-f-]{36}$/);
  const sessionId = new URL(page.url()).pathname.split("/").at(-1) ?? "";

  const participants = await Promise.all(
    Array.from({ length: ANSWERERS }, async (_, n) => {
      const [joined] = await rpcAsAdmin<{ participant_id: string }[]>(request, "join_session", {
        target_session: sessionId,
        chosen_name: `Student ${n + 1}`,
      });
      if (!joined) throw new Error("a guest could not join");
      return joined.participant_id;
    }),
  );

  /** Every guest answers the question the room is on; the first `right` of them pick the key. */
  const answerAll = async (item: Mc, itemId: string, position: number, right: number) => {
    await expect
      .poll(() => roomOf(request, sessionId), { timeout: 15_000 })
      .toEqual({ status: "running", current_position: position, reveal: false });
    const key = item.answerKey.correctOptionId;
    const wrong = item.content.options.find((option) => option.id !== key)?.id;
    if (!wrong) throw new Error("the fixture has one option");
    await Promise.all(
      participants.map(async (who, n) => {
        const response = { type: "multiple_choice" as const, optionId: n < right ? key : wrong };
        const { score, ...reveal } = scoreSubmission(item, response);
        const [written] = await rpcAsAdmin<{ refusal: string | null }[]>(
          request,
          "record_session_response",
          {
            target_session: sessionId,
            participant: who,
            at_position: position,
            target_item: itemId,
            answer: response,
            earned: score.points,
            possible: score.maxPoints,
            scoring_model: score.model,
            marks: score.breakdown,
            row_groups: score.groups ?? null,
            scored_reveal: reveal,
          },
        );
        expect(written?.refusal ?? null, `answer ${n + 1} at ${position}`).toBeNull();
      }),
    );
  };

  // The few who got the hard one right also got the other one right, so both questions separate
  // the stronger students from the weaker; only the hard one is flagged, as too hard.
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await answerAll(seeded.hard, seeded.hardId, 1, HARD_RIGHT);
  await page.getByRole("button", { name: "Show answer", exact: true }).click();
  await page.getByRole("button", { name: "Next question", exact: true }).click();
  await answerAll(seeded.fine, seeded.fineId, 2, FINE_RIGHT);

  await page.getByRole("button", { name: "End live session", exact: true }).click();
  await page.getByRole("button", { name: "End live session", exact: true }).click();
  await expect(page.getByRole("link", { name: "Open the report", exact: true })).toBeVisible();
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Presses Tab until `target` has focus, as a keyboard-only teacher would. */
async function tabTo(page: Page, target: Locator, most = 150): Promise<void> {
  for (let n = 0; n < most; n += 1) {
    if (await target.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  await expect(target).toBeFocused();
}

async function checkPage(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, `${name}: the page scrolls sideways`).toBeLessThanOrEqual(0);
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(
    violations.map(
      (v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(" ")).join(", ")})`,
    ),
    `${name}: axe`,
  ).toEqual([]);
  await testInfo.attach(`${testInfo.project.name}-${name}.png`, {
    body: await page.screenshot({ fullPage: true, animations: "disabled" }),
    contentType: "image/png",
  });
}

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

test("a teacher filters to Needs a look, opens the question and sees the wrong answer that pulled most", async ({
  page,
  browser,
  request,
}, testInfo) => {
  test.slow();
  const stamp = `${testInfo.project.name}-${Date.now() % 1_000_000}`;
  const orgId = await signInAsInstructorInEmptyOrg(page, request, `results-${stamp}`);
  const seeded = await seedQuiz(request, orgId, stamp);
  await endedSession(page, request, seeded);

  // 1. The quiz page: each row says its answers and average, and the hard one its flag.
  await page.goto(`/author/banks/${seeded.bankId}`);
  const list = page.getByRole("list", { name: "Questions", exact: true });
  // The question rows only: each row holds its own Tags list, whose chips are list items too.
  const rows = list.locator(":scope > li");
  const hardRow = rows.filter({ hasText: seeded.hardStem });
  const fineRow = rows.filter({ hasText: seeded.fineStem });
  await expect(hardRow.getByTestId("question-results")).toHaveText(
    `${ANSWERERS} answers · Average 17%`,
  );
  await expect(hardRow.getByTestId("question-flag")).toHaveText(["Few students got this right"]);
  await expect(fineRow.getByTestId("question-results")).toHaveText(
    `${ANSWERERS} answers · Average 58%`,
  );
  await expect(fineRow.getByTestId("question-flag")).toHaveCount(0);
  await checkPage(page, testInfo, "quiz-page-results");

  // 2. Needs a look, by keyboard: kept in the address, listing only the flagged question.
  const lookLink = page.getByRole("link", { name: "Needs a look", exact: true });
  await tabTo(page, lookLink);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/[?&]look=1(&|$)/);
  await expect(lookLink).toHaveAttribute("aria-current", "true");
  await expect(
    page.getByRole("link", { name: "Remove filter Needs a look", exact: true }),
  ).toBeVisible();
  await expect(rows).toHaveCount(1);
  await expect(list.getByText(seeded.hardStem, { exact: true })).toBeVisible();
  await expect(list.getByText(seeded.fineStem, { exact: true })).toHaveCount(0);
  // The address is the record: opening it again lists the same.
  await page.reload();
  await expect(rows).toHaveCount(1);
  await checkPage(page, testInfo, "quiz-page-needs-a-look");

  // 3. Open the question, by keyboard, and read why.
  // The row's own link starts with the stem; its Play link starts with "Play".
  const open = list.getByRole("link", { name: new RegExp(`^${escapeRegExp(seeded.hardStem)}`) });
  await tabTo(page, open);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/author/items/${seeded.hardId}$`));
  const panel = page.getByRole("region", { name: "Results", exact: true });
  await expect(panel.getByRole("list", { name: "Figures", exact: true })).toContainText(
    `Answers${ANSWERERS}`,
  );
  const look = panel.getByRole("list", { name: "Needs a look", exact: true });
  await expect(look).toContainText("Few students got this right");
  await expect(look).toContainText("A wrong answer was chosen more than the right one");
  await expect(
    panel.getByText(
      `The wrong answer chosen most: “${seeded.pulledLabel}”, by ${ANSWERERS - HARD_RIGHT} of ${ANSWERERS} answers.`,
      { exact: true },
    ),
  ).toBeVisible();
  const view = panel.getByTestId("results-view");
  await expect(view).toHaveAttribute("data-ink", "neutral");
  await expect(view.getByTestId("result-correct")).toHaveCount(1);
  await expect(panel.getByTestId("separation-figure")).toBeVisible();

  // Below 1280px the panel is under the editor; the link at the top takes a keyboard there.
  if (testInfo.project.name !== "desktop-1280") {
    const jump = page.getByRole("link", { name: "Go to results", exact: true });
    await tabTo(page, jump);
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/#question-results$/);
  }
  await expect(panel).toBeInViewport();
  await checkPage(page, testInfo, "question-results-panel");

  // 4. A teacher of another workspace: not-found for the question page, as today.
  const other = await (await browser.newContext()).newPage();
  await signInAsInstructorInEmptyOrg(other, request, `results-other-${stamp}`);
  const refused = await other.goto(`/author/items/${seeded.hardId}`);
  expect(refused?.status()).toBe(404);
  await expect(other.getByText("Few students got this right", { exact: true })).toHaveCount(0);
  await other.context().close();
});

test("a phone in a live session of the same quiz is handed none of its results", async ({
  page,
  browser,
  request,
}, testInfo) => {
  // The bytes are the same whatever the screen, so one project runs it: the phone the rule is for.
  test.skip(testInfo.project.name !== "phone-375", "the response bytes do not depend on viewport");
  test.slow();
  const stamp = `bytes-${Date.now() % 1_000_000}`;
  const orgId = await signInAsInstructorInEmptyOrg(page, request, `results-${stamp}`);
  const seeded = await seedQuiz(request, orgId, stamp);
  await endedSession(page, request, seeded);

  // The control: the teacher's own question page carries every marker, so the probe can see them.
  const teacher = await bytesOf(page.context(), `/author/items/${seeded.hardId}`);
  for (const marker of RESULT_MARKERS) expect(teacher, marker).toContain(marker);
  expect(teacher).toContain(seeded.pulledLabel);

  // A second live session of the same quiz, joined by a phone and started on the hard question.
  await page.goto(`/author/banks/${seeded.bankId}`);
  await page.getByRole("button", { name: "Start a live session", exact: true }).click();
  await expect(page).toHaveURL(/\/live\/[0-9a-f-]{36}$/);
  const code = (await page.getByTestId("join-code").innerText()).replace(/\s/g, "");
  const phone = await phoneFor(browser, new URL(page.url()).origin);
  const joinBytes = await bytesOf(phone.context(), `/join/${code}`);
  expect(joinBytes).toContain(code);
  for (const marker of RESULT_MARKERS) expect(joinBytes, marker).not.toContain(marker);

  await phone.goto(`/join/${code}`);
  await phone.getByRole("textbox", { name: "Display name", exact: true }).fill("Results Phone");
  await phone.getByRole("button", { name: "Join", exact: true }).click();
  await expect(phone).toHaveURL(/\/play\/[0-9a-f-]{36}$/);
  const playPath = new URL(phone.url()).pathname;
  await expect(page.getByTestId("present-count")).toHaveText("1 phone connected", {
    timeout: 15_000,
  });
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect(phone.getByText(seeded.hardStem, { exact: true })).toBeVisible({ timeout: 15_000 });

  // The phone's page is this phone's (its control: the name it joined with) and carries nothing of
  // the results. It carries no question either (ADR 0003): the question reaches the phone in the
  // view it fetches, so that response is checked too, with the stem it delivers as its control.
  const play = await bytesOf(phone.context(), playPath);
  expect(play).toContain("Results Phone");
  for (const marker of RESULT_MARKERS) expect(play, marker).not.toContain(marker);
  expect(play).not.toContain("Average 17%");
  const viewed = await phone.context().request.post("/api/live/view", {
    headers: { "content-type": "application/json" },
    data: "{}",
  });
  expect(viewed.status()).toBe(200);
  const view = wireText(await viewed.text());
  expect(view).toContain(seeded.hardStem);
  for (const marker of RESULT_MARKERS) expect(view, marker).not.toContain(marker);
  expect(view).not.toContain("Average 17%");

  await phone.context().close();
});
