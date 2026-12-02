import AxeBuilder from "@axe-core/playwright";
import {
  expect,
  test,
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  type Page,
  type TestInfo,
} from "@playwright/test";
import { fromItemRow } from "../src/lib/supabase/itemRows";
import { KEY_MARKERS, wireText } from "./bytes";
import { latestSignInLink, openSignInLink } from "./mailbox";
import { makeReviewDueNow } from "./reviewDb";
import {
  insertAsAdmin,
  insertManyAsAdmin,
  rpcAsAdmin,
  selectAsAdmin,
  signInAsNewAuthor,
} from "./signIn";
import { skipWelcomes } from "./welcome";

// #628: the Review card on the student home, on a phone. A student with a question due sees
// "1 question to review today", starts, answers it right, reads "Back in 3 days", and the home then
// says nothing is due with the day the next one comes back. A wrong answer reads "Back tomorrow"
// and is not due again today. On the real bytes: the home and the sitting's page carry no key or
// rationale (the control: the teacher's own page for the question does), and the answer carries
// the key of the question answered and no other. A second student who opens the sitting's address
// gets a 404. Needs the local Supabase stack; CI runs it in the `auth-e2e` job.
//
// The misses are made through the same functions the app uses (a practice run, a recorded wrong
// answer, which puts the question on the list due in 24 hours); then `makeReviewDueNow` moves the
// due time back, since nothing a test may call can (`reviewDb.ts`). Everything is this test's own:
// its teacher, class, quiz and students.
test.skip(process.env.E2E_AUTH !== "1", "set E2E_AUTH=1 with the local Supabase stack running");

const ANSWER_ROUTE = "/api/practice/answer";

interface Question {
  marker: string;
  stem: string;
  right: string;
  wrong: string;
  /** Two more wrong options: a multiple choice has four to six (docs/01-NGN-ITEM-SPEC.md). */
  others: readonly [string, string];
  rationale: string;
}

const QUESTIONS: readonly Question[] = [
  {
    marker: "review_e2e_1",
    stem: "Review e2e 1: a client with heart failure gains 2 kg overnight. What comes first?",
    right: "Auscultate the lung bases",
    wrong: "Encourage oral fluids",
    others: ["Ambulate the client in the hall", "Offer a low-sodium snack"],
    rationale: "Review rationale one: sudden weight gain points to fluid overload.",
  },
  {
    marker: "review_e2e_2",
    stem: "Review e2e 2: a client on insulin is shaky and sweating. What comes first?",
    right: "Check the blood glucose",
    wrong: "Give the next insulin dose",
    others: ["Document the findings", "Encourage the client to rest"],
    rationale: "Review rationale two: shaking and sweating suggest hypoglycemia.",
  },
];

/**
 * A published multiple choice worth one point. Fictional content. It must be a valid item: the
 * app reads a run's questions through the item schema and leaves out any that does not parse, so
 * an invalid row would put a sitting on screen with no question in it. Checked here, before it is
 * inserted, so a bad row fails as itself.
 */
function itemRow(orgId: string, bankId: string, question: Question) {
  const row = {
    org_id: orgId,
    bank_id: bankId,
    type: "multiple_choice",
    cjmm_step: 5,
    status: "published",
    content: {
      id: question.marker,
      stem: { kind: "markdown", value: question.stem },
      meta: {},
      content: {
        options: [
          { id: "opt_a", label: question.right },
          { id: "opt_b", label: question.wrong },
          { id: "opt_c", label: question.others[0] },
          { id: "opt_d", label: question.others[1] },
        ],
      },
    },
    answer_key: { correctOptionId: "opt_a" },
    rationale: { general: { kind: "markdown", value: question.rationale } },
    scoring: { model: "zero_one", maxPoints: 1 },
  };
  const parsed = fromItemRow({ ...row, tags: [], version: 1 });
  if (!parsed.ok)
    throw new Error(`${question.marker} is not a valid item: ${parsed.errors.join("; ")}`);
  return row;
}

async function expectNoAxeViolations(page: Page): Promise<void> {
  const axe = await new AxeBuilder({ page }).analyze();
  expect(axe.violations).toEqual([]);
}

async function createClass(page: Page, name: string): Promise<{ id: string; invite: string }> {
  await page.goto("/author");
  await page.getByRole("link", { name: "Classes", exact: true }).click();
  await page.getByRole("textbox", { name: "Class name", exact: true }).fill(name);
  await page.getByRole("button", { name: "Create class", exact: true }).click();
  await expect(page).toHaveURL(/\/author\/classes\/[0-9a-f-]{36}$/);
  const id = page.url().split("/").at(-1) as string;
  const invite = await page.getByRole("textbox", { name: "Invite link", exact: true }).inputValue();
  return { id, invite };
}

/** A student on a phone who joins the class from its invite link; their id from the roster. */
async function joinAsStudent(
  browser: Browser,
  request: APIRequestContext,
  testInfo: TestInfo,
  klass: { id: string; invite: string },
  label: string,
): Promise<{ context: BrowserContext; page: Page; studentId: string }> {
  const { viewport, isMobile, hasTouch } = testInfo.project.use;
  const context = await browser.newContext({
    viewport,
    isMobile,
    hasTouch,
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  await skipWelcomes(page);
  await page.goto(klass.invite);
  const email = `student-${label}-${testInfo.project.name}-${Date.now()}@example.test`;
  const since = new Date();
  await page.getByRole("textbox", { name: "Email address", exact: true }).fill(email);
  await page
    .getByRole("button", { name: "Join with an emailed link instead", exact: true })
    .click();
  await page.getByRole("button", { name: "Email me a link to join", exact: true }).click();
  await openSignInLink(page, await latestSignInLink(request, email, since));
  await expect(page).toHaveURL(/\/learn$/);
  const members = await selectAsAdmin<{ profile_id: string }>(
    request,
    "class_members",
    `class_id=eq.${klass.id}&select=profile_id,joined_at&order=joined_at.desc&limit=1`,
  );
  const studentId = members[0]?.profile_id;
  if (!studentId) throw new Error("the student did not join");
  return { context, page, studentId };
}

/**
 * A teacher, a class, a quiz of `count` questions shared for practice with it, and one student who
 * missed every one of them in practice a day ago, so each is due for review now.
 */
async function seedDueQuestions(
  page: Page,
  browser: Browser,
  request: APIRequestContext,
  testInfo: TestInfo,
  count: number,
) {
  const project = testInfo.project.name;
  await signInAsNewAuthor(page, request, `review-${project}`);
  const klass = await createClass(page, `NUR 330 ${Date.now() % 100_000}`);
  const [classRow] = await selectAsAdmin<{ org_id: string }>(
    request,
    "classes",
    `id=eq.${klass.id}&select=org_id`,
  );
  if (!classRow) throw new Error("no class");
  const orgId = classRow.org_id;
  const bank = await insertAsAdmin<{ id: string }>(request, "item_banks", {
    org_id: orgId,
    name: `Review e2e ${project} ${Date.now()}`,
  });
  const questions = QUESTIONS.slice(0, count);
  const rows = await insertManyAsAdmin<{ id: string; content: { id: string } }>(
    request,
    "items",
    questions.map((question) => itemRow(orgId, bank.id, question)),
  );
  const items = questions.map((question) => {
    const row = rows.find((each) => each.content.id === question.marker);
    if (!row) throw new Error(`${question.marker} was not inserted`);
    return { ...question, itemId: row.id };
  });
  await insertAsAdmin(request, "bank_practice_shares", {
    org_id: orgId,
    bank_id: bank.id,
    class_id: klass.id,
  });

  const student = await joinAsStudent(browser, request, testInfo, klass, "review");

  // Missed in practice, as the app records a practice answer: the question enters review.
  const [run] = await rpcAsAdmin<{ run_id: string }[]>(request, "open_practice_run", {
    student: student.studentId,
    target_bank: bank.id,
    fresh: true,
  });
  if (!run) throw new Error("no practice run");
  for (const item of items) {
    const outcome = await rpcAsAdmin<string>(request, "record_practice_response", {
      student: student.studentId,
      target_run: run.run_id,
      target_item: item.itemId,
      answer: { type: "multiple_choice", optionId: "opt_b" },
      earned: 0,
      possible: 1,
      marks: { model: "zero_one", maxPoints: 1, points: 0, breakdown: [] },
    });
    expect(outcome).toBe("recorded");
  }
  expect(makeReviewDueNow(student.studentId)).toBe(count);
  return { teacher: page, klass, items, student };
}

/** Answers the question on screen and returns the answer route's bytes as the phone got them. */
async function answer(page: Page, option: string): Promise<{ status: number; body: string }> {
  await page.getByRole("radio", { name: option }).click();
  const [response] = await Promise.all([
    page.waitForResponse((res) => res.url().endsWith(ANSWER_ROUTE)),
    page.getByRole("button", { name: "Submit", exact: true }).click(),
  ]);
  return { status: response.status(), body: wireText(await response.text()) };
}

test("a student with one question due reviews it on a phone and reads when it comes back", async ({
  page,
  browser,
  request,
}, testInfo) => {
  test.skip(testInfo.project.name !== "phone-375", "the review story is told on a phone");
  test.slow();
  const shot = (name: string) => `test-results/screenshots/${testInfo.project.name}/${name}.png`;
  const { teacher, klass, items, student } = await seedDueQuestions(
    page,
    browser,
    request,
    testInfo,
    1,
  );
  const [question] = items;
  if (!question) throw new Error("no question");
  const phone = student.page;

  // The control: the teacher's own page for the question carries its rationale.
  const authorBytes = wireText(
    await (await teacher.context().request.get(`/author/items/${question.itemId}`)).text(),
  );
  expect(authorBytes).toContain(question.rationale);

  // The home: the card, above the assignments list, and no key or rationale in its bytes.
  await phone.goto("/learn");
  const card = phone.getByRole("region", { name: "Review", exact: true });
  await expect(card.getByText("1 question to review today", { exact: true })).toBeVisible();
  const home = await phone.context().request.get("/learn");
  expect(home.status()).toBe(200);
  const homeBytes = wireText(await home.text());
  expect(homeBytes).toContain("1 question to review today");
  expect(homeBytes).not.toContain(question.rationale);
  for (const marker of KEY_MARKERS) expect(homeBytes).not.toContain(marker);
  await expectNoAxeViolations(phone);
  await phone.screenshot({ path: shot("review-home-due"), fullPage: true });

  // Start, by touch: the sitting opens in the practice player, one question.
  await card.getByRole("button", { name: "Start", exact: true }).tap();
  await expect(phone).toHaveURL(/\/learn\/review\/[0-9a-f-]{36}$/);
  const reviewPath = new URL(phone.url()).pathname;
  await expect(phone.getByRole("heading", { level: 1, name: "Review", exact: true })).toBeVisible();
  await expect(phone.getByTestId("practice-count")).toHaveText("0 of 1 done");

  // The sitting's question list: the stem, and no key or rationale.
  const sitting = await phone.context().request.get(reviewPath);
  expect(sitting.status()).toBe(200);
  const sittingBytes = wireText(await sitting.text());
  expect(sittingBytes).toContain(question.stem.slice(0, 40));
  expect(sittingBytes).not.toContain(question.rationale);
  for (const marker of KEY_MARKERS) expect(sittingBytes).not.toContain(marker);

  // A second student in the same class opens the address: not found.
  const second = await joinAsStudent(browser, request, testInfo, klass, "review-second");
  expect((await second.context.request.get(reviewPath)).status()).toBe(404);
  await second.context.close();

  // Answered right: its key and rationale arrive with the answer, and when it comes back.
  const reply = await answer(phone, question.right);
  expect(reply.status).toBe(200);
  expect(reply.body).toContain(question.rationale);
  expect(reply.body).toContain('"review":{"kind":"back","days":3}');
  await expect(phone.getByText("Back in 3 days", { exact: true })).toBeVisible();
  await expect(phone.getByText(question.rationale, { exact: false })).toBeVisible();
  await expectNoAxeViolations(phone);
  await phone.screenshot({ path: shot("review-answered"), fullPage: true });

  // The end: how many right, how many coming back, and when the next is due.
  await phone.getByRole("button", { name: "See results", exact: true }).click();
  await expect(
    phone.getByRole("heading", { level: 2, name: "Review finished", exact: true }),
  ).toBeVisible();
  await expect(phone.getByText("1 of 1 right", { exact: true })).toBeVisible();
  await expect(phone.getByText("1 coming back", { exact: true })).toBeVisible();
  await expect(phone.getByText(/^Next: \w+\.$/)).toBeVisible();
  await expectNoAxeViolations(phone);
  await phone.screenshot({ path: shot("review-finished"), fullPage: true });

  // The home now has nothing due, and names the day the next one comes back.
  await phone.getByRole("link", { name: "Back to your classes", exact: true }).first().click();
  await expect(phone).toHaveURL(/\/learn$/);
  const after = phone.getByRole("region", { name: "Review", exact: true });
  await expect(after.getByText(/^Nothing to review today\. Next: \w+\.$/)).toBeVisible();
  await expect(after.getByRole("button")).toHaveCount(0);
  await phone.screenshot({ path: shot("review-home-waiting"), fullPage: true });
  await student.context.close();
});

test("a wrong answer in review comes back tomorrow, not again today, and the answer carries one key", async ({
  page,
  browser,
  request,
}, testInfo) => {
  test.skip(testInfo.project.name !== "phone-375", "the review story is told on a phone");
  test.slow();
  const { items, student } = await seedDueQuestions(page, browser, request, testInfo, 2);
  const [first, second] = items;
  if (!first || !second) throw new Error("no questions");
  const phone = student.page;

  await phone.goto("/learn");
  const card = phone.getByRole("region", { name: "Review", exact: true });
  await expect(card.getByText("2 questions to review today", { exact: true })).toBeVisible();
  await card.getByRole("button", { name: "Start", exact: true }).tap();
  await expect(phone).toHaveURL(/\/learn\/review\/[0-9a-f-]{36}$/);

  // The question on screen first (they fell due together; the sitting orders them by id).
  const onScreen = (await phone.getByText(first.stem, { exact: false }).count()) > 0;
  const [now, later] = onScreen ? [first, second] : [second, first];

  // Wrong: its own key and rationale are in the answer, the other question's are not.
  const wrong = await answer(phone, now.wrong);
  expect(wrong.status).toBe(200);
  expect(wrong.body).toContain(now.rationale);
  expect(wrong.body).toContain("correctOptionId");
  expect(wrong.body).not.toContain(later.rationale);
  expect(wrong.body).not.toContain(later.stem.slice(0, 40));
  expect(wrong.body).toContain('"review":{"kind":"back","days":1}');
  await expect(phone.getByText("Back tomorrow", { exact: true })).toBeVisible();

  await phone.getByRole("button", { name: "Next question", exact: true }).click();
  const right = await answer(phone, later.right);
  expect(right.status).toBe(200);
  await expect(phone.getByText("Back in 3 days", { exact: true })).toBeVisible();

  await phone.getByRole("button", { name: "See results", exact: true }).click();
  await expect(phone.getByText("1 of 2 right", { exact: true })).toBeVisible();
  await expect(phone.getByText("2 coming back", { exact: true })).toBeVisible();
  // The missed one is not due again today: nothing more to review, and it is next, tomorrow.
  await expect(phone.getByRole("button", { name: "Review more", exact: true })).toHaveCount(0);
  await expect(phone.getByText("Next: tomorrow.", { exact: true })).toBeVisible();

  await phone.goto("/learn");
  await expect(
    phone
      .getByRole("region", { name: "Review", exact: true })
      .getByText("Nothing to review today. Next: tomorrow.", { exact: true }),
  ).toBeVisible();
  await student.context.close();
});
