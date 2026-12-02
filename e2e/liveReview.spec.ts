import { randomBytes } from "node:crypto";
import { expect, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { fromItemRow } from "../src/lib/supabase/itemRows";
import { latestSignInLink, openSignInLink } from "./mailbox";
import { makeReviewDueNow } from "./reviewDb";
import {
  createAccountWithoutRole,
  insertAsAdmin,
  insertManyAsAdmin,
  selectAsAdmin,
  signInAsNewAuthor,
  uniqueEmail,
  updateAsAdmin,
} from "./signIn";
import { skipWelcomes } from "./welcome";

// #629: questions missed in a class live session join the review list. A teacher runs a live
// session of two questions for a class; a signed-in member answers the first wrong on their phone
// and leaves the second blank; the teacher ends it. The member's results page says the 2 they
// missed are in their review, and once the home has loaded (the pick-up runs after its response)
// its Review card says the next one is due tomorrow: the miss counts from the session's end. Moved
// a day back (`reviewDb.ts`, as #628's e2e does), both are due today. Needs the local Supabase
// stack; CI runs it in the `auth-e2e` job.
test.skip(process.env.E2E_AUTH !== "1", "set E2E_AUTH=1 with the local Supabase stack running");

// supabase/seed.sql: the Samples quiz's workspace, the one a new author teaches in.
const SAMPLES_BANK = "00000000-0000-4000-8000-000000000002";
const CLASS_CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

/** The same four options on both questions, so the wrong one is found whichever comes first. */
const RIGHT = "Auscultate the lung bases";
const WRONG = "Encourage oral fluids";
const OPTIONS = [RIGHT, WRONG, "Ambulate the client in the hall", "Offer a low-sodium snack"];

const QUESTIONS = [
  {
    marker: "live_review_e2e_1",
    stem: "Live review e2e 1: a client with heart failure gains 2 kg overnight. What comes first?",
  },
  {
    marker: "live_review_e2e_2",
    stem: "Live review e2e 2: a client with heart failure is short of breath lying flat. What comes first?",
  },
] as const;

/** A published multiple choice worth one point, checked against the item schema. Fictional. */
function itemRow(orgId: string, bankId: string, question: (typeof QUESTIONS)[number]) {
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
        options: OPTIONS.map((label, index) => ({ id: `opt_${"abcd"[index]}`, label })),
      },
    },
    answer_key: { correctOptionId: "opt_a" },
    rationale: { general: { kind: "markdown", value: "Fluid overload comes first." } },
    scoring: { model: "zero_one", maxPoints: 1 },
  };
  const parsed = fromItemRow({ ...row, tags: [], version: 1 });
  if (!parsed.ok)
    throw new Error(`${question.marker} is not a valid item: ${parsed.errors.join("; ")}`);
  return row;
}

async function makeClass(request: APIRequestContext, orgId: string, name: string) {
  const code = Array.from(
    randomBytes(8),
    (byte) => CLASS_CODE_ALPHABET[byte % CLASS_CODE_ALPHABET.length],
  ).join("");
  return insertAsAdmin<{ id: string }>(request, "classes", {
    org_id: orgId,
    name,
    invite_token: randomBytes(24).toString("base64url"),
    join_code: code,
  });
}

/** A student of `orgId` on the class's roster, signed in on a phone of their own. */
async function signedInMember(
  browser: Browser,
  request: APIRequestContext,
  orgId: string,
  classId: string,
  use: {
    viewport?: { width: number; height: number } | null;
    isMobile?: boolean;
    hasTouch?: boolean;
  },
): Promise<{ page: Page; userId: string }> {
  const email = uniqueEmail("student-live-review");
  const userId = await createAccountWithoutRole(request, email);
  await updateAsAdmin(request, "profiles", `id=eq.${userId}`, {
    org_id: orgId,
    role: "student",
    display_name: "Mia Chen",
  });
  await insertAsAdmin(request, "class_members", { class_id: classId, profile_id: userId });

  const context = await browser.newContext({ ...use, reducedMotion: "reduce" });
  const page = await context.newPage();
  await skipWelcomes(page);
  await page.goto("/sign-in");
  const since = new Date();
  await page.getByRole("textbox", { name: "Email address", exact: true }).fill(email);
  await page
    .getByRole("button", { name: "Sign in with an emailed link instead", exact: true })
    .click();
  await page.getByRole("button", { name: "Email me a sign-in link", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Check your email", exact: true })).toBeVisible();
  await openSignInLink(page, await latestSignInLink(request, email, since));
  await expect(page).toHaveURL(/\/learn$/);
  return { page, userId };
}

const reviewCard = (page: Page) => page.getByRole("region", { name: "Review", exact: true });

test("questions missed in a class live session come back in review a day after it ends", async ({
  page,
  browser,
  request,
}, testInfo) => {
  test.skip(testInfo.project.name !== "phone-375", "the student's side is told on a phone");
  test.slow();
  const shot = (name: string) => `test-results/screenshots/${testInfo.project.name}/${name}.png`;
  const stamp = `${testInfo.project.name} ${Date.now() % 1_000_000}`;
  await signInAsNewAuthor(page, request, `live-review-${testInfo.project.name}`);
  const [samples] = await selectAsAdmin<{ org_id: string }>(
    request,
    "item_banks",
    `id=eq.${SAMPLES_BANK}&select=org_id`,
  );
  if (!samples) throw new Error("the seeded Samples bank is missing");
  const orgId = samples.org_id;
  const className = `NUR 629 ${stamp}`;
  const madeClass = await makeClass(request, orgId, className);
  const bank = await insertAsAdmin<{ id: string }>(request, "item_banks", {
    org_id: orgId,
    name: `Live review e2e ${stamp}`,
  });
  await insertManyAsAdmin(
    request,
    "items",
    QUESTIONS.map((question) => itemRow(orgId, bank.id, question)),
  );

  // The teacher starts it for the class.
  await page.goto(`/author/banks/${bank.id}`);
  await page.getByRole("button", { name: "Live session options", exact: true }).click();
  await page
    .getByRole("combobox", { name: "For a class", exact: true })
    .selectOption({ label: className });
  await page.getByRole("button", { name: "Start a live session", exact: true }).click();
  await expect(page).toHaveURL(/\/live\/[0-9a-f-]{36}$/);
  const sessionId = new URL(page.url()).pathname.split("/").at(-1) ?? "";
  const code = (await page.getByTestId("join-code").innerText()).replace(/\s/g, "");

  // A member joins on their phone, signed in, and is linked.
  const { viewport, isMobile, hasTouch } = testInfo.project.use;
  const member = await signedInMember(browser, request, orgId, madeClass.id, {
    viewport,
    isMobile,
    hasTouch,
  });
  const phone = member.page;
  await phone.goto(`/join/${code}`);
  await phone.getByRole("button", { name: "Join", exact: true }).click();
  await expect(phone).toHaveURL(/\/play\/[0-9a-f-]{36}$/);
  const [participant] = await selectAsAdmin<{ id: string }>(
    request,
    "participants",
    `session_id=eq.${sessionId}&profile_id=eq.${member.userId}&select=id`,
  );
  if (!participant) throw new Error("the member was not linked");

  // Question 1: answered wrong, through the submit route as the phone sends it.
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await phone.getByRole("radio", { name: `B ${WRONG}`, exact: true }).click({ timeout: 15_000 });
  await phone.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(phone.getByTestId("answer-sent")).toBeVisible();
  await expect
    .poll(async () =>
      (
        await selectAsAdmin<{ points: number }>(
          request,
          "session_responses",
          `session_id=eq.${sessionId}&participant_id=eq.${participant.id}&select=points`,
        )
      ).map((row) => row.points),
    )
    .toEqual([0]);

  // Question 2: reached, and left blank. Then the teacher ends the session.
  await page.getByRole("button", { name: "Show answer", exact: true }).click();
  await page.getByRole("button", { name: "Next question", exact: true }).click();
  await expect
    .poll(async () =>
      (
        await selectAsAdmin<{ current_position: number }>(
          request,
          "sessions",
          `id=eq.${sessionId}&select=current_position`,
        )
      ).map((row) => row.current_position),
    )
    .toEqual([2]);
  await page.getByRole("button", { name: "End live session", exact: true }).click();
  await page.getByRole("button", { name: "End live session", exact: true }).click();
  await expect(page.getByRole("link", { name: "Open the report", exact: true })).toBeVisible();

  // The results page: both missed, and a line that says where they went.
  await phone.goto(`/learn/live/${sessionId}`);
  await expect(phone.getByTestId("live-review-line")).toHaveText(
    "The 2 you missed are in your review.",
  );
  await expect(
    phone.getByRole("button", { name: "Review what I missed", exact: true }),
  ).toBeVisible();
  await phone.screenshot({ path: shot("live-review-results"), fullPage: true });

  // The home picks them up after its response; the next load shows them waiting a day.
  await expect(async () => {
    await phone.goto("/learn");
    await expect(
      reviewCard(phone).getByText("Nothing to review today. Next: tomorrow.", { exact: true }),
    ).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await phone.screenshot({ path: shot("live-review-home-waiting"), fullPage: true });

  // A day on, both are due.
  expect(makeReviewDueNow(member.userId)).toBe(2);
  await phone.goto("/learn");
  await expect(
    reviewCard(phone).getByText("2 questions to review today", { exact: true }),
  ).toBeVisible();
  await expect(reviewCard(phone).getByRole("button", { name: "Start", exact: true })).toBeVisible();
  await phone.screenshot({ path: shot("live-review-home-due"), fullPage: true });

  await phone.context().close();
});
