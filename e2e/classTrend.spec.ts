import { randomBytes } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type APIRequestContext } from "@playwright/test";
import { formatSessionDate } from "../src/components/live/report/formatDate";
import {
  createAccountWithoutRole,
  insertAsAdmin,
  rpcAsAdmin,
  selectAsAdmin,
  signInAsNewAuthor,
  uniqueEmail,
  updateAsAdmin,
} from "./signIn";

// #619: a class over time. Four ended class live sessions, five members answering one Take
// Action question in each, so every figure has enough answers. The Progress tab's Over time
// section names the lowest step and shows its four figures, and the table reads the same ones.
// Needs the local Supabase stack; CI runs it in the `auth-e2e` job.
test.skip(process.env.E2E_AUTH !== "1", "set E2E_AUTH=1 with the local Supabase stack running");

// The seeded "Samples" bank (supabase/seed.sql) and its multiple choice question, tagged with step
// 5 (Take Action) and no client needs category.
const SAMPLES_BANK = "00000000-0000-4000-8000-000000000002";
const TAKE_ACTION_ITEM = "00000000-0000-4000-8000-000000000100";
const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

const code = (length: number) =>
  Array.from(randomBytes(length), (byte) => CODE_ALPHABET[byte % CODE_ALPHABET.length]).join("");

/** Points out of 1 for each of the five members, live session by live session: 40, 60, 60, 80%. */
const MARKS = [
  [1, 1, 0, 0, 0],
  [1, 1, 1, 0, 0],
  [0, 1, 1, 1, 0],
  [1, 1, 1, 1, 0],
] as const;

async function member(request: APIRequestContext, orgId: string, classId: string, name: string) {
  const userId = await createAccountWithoutRole(request, uniqueEmail("class-trend"));
  await updateAsAdmin(request, "profiles", `id=eq.${userId}`, {
    org_id: orgId,
    role: "student",
    display_name: name,
  });
  await insertAsAdmin(request, "class_members", { class_id: classId, profile_id: userId });
  return userId;
}

/**
 * One class live session, run with the local secret key the way the room runs one: it starts in
 * the lobby, the members join linked to their accounts, it moves to its one question, each answer
 * is written by the same function the submit route calls, and it ends.
 */
async function runSession(
  request: APIRequestContext,
  setup: { orgId: string; hostId: string; classId: string; members: string[] },
  title: string,
  marks: readonly number[],
) {
  const session = await insertAsAdmin<{ id: string }>(request, "sessions", {
    org_id: setup.orgId,
    host_id: setup.hostId,
    class_id: setup.classId,
    bank_id: SAMPLES_BANK,
    title,
    code: code(6),
    item_set: [TAKE_ACTION_ITEM],
  });
  const participants: string[] = [];
  for (const [index, profileId] of setup.members.entries()) {
    const [joined] = await rpcAsAdmin<{ participant_id: string }[]>(request, "join_session", {
      target_session: session.id,
      chosen_name: `Student ${index + 1}`,
      joining_profile: profileId,
    });
    if (!joined) throw new Error("a member could not join");
    participants.push(joined.participant_id);
  }
  await updateAsAdmin(request, "sessions", `id=eq.${session.id}`, {
    status: "running",
    current_position: 1,
  });
  for (const [index, participant] of participants.entries()) {
    const [written] = await rpcAsAdmin<{ refusal: string | null }[]>(
      request,
      "record_session_response",
      {
        target_session: session.id,
        participant,
        at_position: 1,
        target_item: TAKE_ACTION_ITEM,
        answer: {},
        earned: marks[index] ?? 0,
        possible: 1,
        scoring_model: "e2e",
        marks: [],
      },
    );
    expect(written?.refusal ?? null).toBeNull();
  }
  await updateAsAdmin(request, "sessions", `id=eq.${session.id}`, { status: "ended" });
  return session.id;
}

test("a class over time names the lowest step and shows its four figures", async ({
  page,
  request,
}, testInfo) => {
  test.slow();
  const stamp = `${testInfo.project.name} ${Date.now() % 1_000_000}`;
  await signInAsNewAuthor(page, request, `trend-${testInfo.project.name}`);

  const [samples] = await selectAsAdmin<{ org_id: string }>(
    request,
    "item_banks",
    `id=eq.${SAMPLES_BANK}&select=org_id`,
  );
  if (!samples) throw new Error("the seeded Samples bank is missing");
  const orgId = samples.org_id;
  const madeClass = await insertAsAdmin<{ id: string }>(request, "classes", {
    org_id: orgId,
    name: `NUR 350 ${stamp}`,
    invite_token: randomBytes(24).toString("base64url"),
    join_code: code(8),
  });
  // A colleague in the same workspace hosts the live sessions; the signed-in teacher reads them.
  const hostId = await createAccountWithoutRole(request, uniqueEmail("trend-host"));
  await updateAsAdmin(request, "profiles", `id=eq.${hostId}`, {
    org_id: orgId,
    role: "instructor",
  });
  const members: string[] = [];
  for (const name of ["Ada", "Bea", "Cal", "Dev", "Eli"]) {
    members.push(await member(request, orgId, madeClass.id, `${name} ${stamp}`));
  }

  // One live session first: not enough for a trend yet.
  const setup = { orgId, hostId, classId: madeClass.id, members };
  const first = await runSession(request, setup, `Trend 1 ${stamp}`, MARKS[0]);
  await page.goto(`/author/classes/${madeClass.id}?tab=progress`);
  const trend = page.getByRole("region", { name: "Over time", exact: true });
  await expect(
    trend.getByText("Trends appear after two live sessions or assignments.", { exact: true }),
  ).toBeVisible();

  for (const [index, marks] of MARKS.slice(1).entries()) {
    await runSession(request, setup, `Trend ${index + 2} ${stamp}`, marks);
  }
  const [opened] = await selectAsAdmin<{ opened_at: string }>(
    request,
    "sessions",
    `id=eq.${first}&select=opened_at`,
  );
  const since = formatSessionDate(opened?.opened_at ?? "");

  await page.goto(`/author/classes/${madeClass.id}?tab=progress`);
  await expect(trend.getByTestId("trend-lowest")).toHaveText("Lowest now: Take Action, 80%");
  const takeAction = trend.getByTestId("trend-step").filter({ hasText: "Take Action" });
  await expect(takeAction).toContainText("First 40%, latest 80%");
  await expect(takeAction).toContainText(`Up 40 points since ${since}`);
  await expect(takeAction.getByTestId("trend-bar")).toHaveCount(4);

  // The table view reads the same four figures.
  await trend.getByText("Show the figures as a table", { exact: true }).click();
  const table = trend.getByRole("table", {
    name: "Each clinical judgment step over time",
    exact: true,
  });
  await expect(table.getByRole("row", { name: /Take Action/ }).getByRole("cell")).toHaveText([
    "40%",
    "60%",
    "60%",
    "80%",
    `Up 40 points since ${since}`,
  ]);

  // The seeded question has no client needs tag: everything is under No category.
  const categories = trend.getByRole("table", { name: "By client needs category", exact: true });
  await expect(categories.getByRole("row", { name: /No category/ }).getByRole("cell")).toHaveText([
    "20",
    "60%",
  ]);
  await expect(
    categories.getByRole("row", { name: /Management of Care/ }).getByRole("cell"),
  ).toHaveText(["0", "Not covered yet"]);

  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations).toEqual([]);
});
