import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

// #268: every message LeaRN sends, rendered with sample data at /gallery/email. Needs no stack:
// it runs against the preview deployment in the e2e workflow and on the local build in auth e2e.
// That it answers 404 on production is checked where the rest of the gallery's closure is:
// scripts/gallery-closed.mjs (on the response bytes) and src/app/gallery/gate.test.ts.

const MESSAGES = [
  { id: "magic-link", name: "Sign-in link", button: "Sign in" },
  { id: "password-reset", name: "Password reset", button: "Choose a new password" },
  { id: "class-invite", name: "Class invite", button: "Join the class" },
  { id: "welcome-student", name: "Welcome, student", button: "Confirm my email address" },
  { id: "welcome-teacher", name: "Welcome, teacher", button: "Confirm my email address" },
  { id: "workspace-invite", name: "Workspace invitation", button: "Accept the invitation" },
  { id: "reminder-opened", name: "Assignment is open", button: "Open the assignment" },
  { id: "reminder-closing-soon", name: "Assignment closes soon", button: "Finish the assignment" },
  {
    id: "email-change-current",
    name: "Email change, current address",
    button: "Confirm the change",
  },
  { id: "email-change-new", name: "Email change, new address", button: "Confirm this address" },
] as const;

test("the email preview renders every message, readable at this width", async ({
  page,
}, testInfo) => {
  const response = await page.goto("/gallery/email");
  expect(response?.status()).toBe(200);
  await expect(
    page.getByRole("heading", { level: 1, name: "Email preview", exact: true }),
  ).toBeVisible();

  for (const message of MESSAGES) {
    const section = page.getByRole("region", { name: message.name, exact: true });
    await expect(section).toBeVisible();
    const email = section.locator(`[data-email="${message.id}"]`);
    await expect(email.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(email.getByRole("link", { name: message.button, exact: true })).toBeVisible();
    // The same link as visible text, for a client that drops the button.
    await expect(email.getByText("Or copy this link into your browser:")).toBeVisible();
  }

  // #704: the notice to the old address has nothing to open, only what happened and who to write to.
  const changed = page.locator('[data-email="email-changed"]');
  await expect(changed.getByRole("heading", { level: 1 })).toHaveText(
    "Your sign-in email was changed",
  );
  await expect(changed).toContainText("support@learnursing.app");

  // The plain-text part of a reminder says the same thing, link included.
  const text = page.locator('[data-email-text="reminder-opened"]');
  await expect(text).toContainText("Week 5: Heart failure & fluid balance is open in LeaRN.");
  await expect(text).toContainText("https://learn.example/learn/assignments/");

  // #360: so does the welcome email's, with its confirm link.
  const welcome = page.locator('[data-email-text="welcome-student"]');
  await expect(welcome).toContainText("Welcome to LeaRN");
  await expect(welcome).toContainText("https://learn.example/auth/confirm?next=%2Flearn&");

  // The workspace invitation shows a name its teacher chose as text, never as markup.
  const invite = page.locator('[data-email="workspace-invite"]');
  await expect(invite).toContainText('in the workspace "Adult Health & "Pharm" team" on LeaRN');
  await expect(page.locator('[data-email-text="workspace-invite"]')).toContainText(
    "https://learn.example/w/sample-invite-token-0123456789ab",
  );

  // Nothing in an email is wider than a phone.
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);

  await page.screenshot({
    path: `test-results/screenshots/${testInfo.project.name}/email-preview.png`,
    fullPage: true,
  });

  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(
    violations
      .filter((v) => v.impact === "serious" || v.impact === "critical")
      .map((v) => `${v.id}: ${v.help}`),
  ).toEqual([]);
});

test("the preview escapes the sample title rather than rendering it as markup", async ({
  page,
}) => {
  await page.goto("/gallery/email");
  const heading = page.locator('[data-email="reminder-opened"] h1');
  await expect(heading).toHaveText("Week 5: Heart failure & fluid balance is open in LeaRN.");
  // An `&` that reached the page as `&amp;amp;` would show up as text here.
  await expect(heading).not.toContainText("&amp;");
});
