import { defineConfig, devices } from "@playwright/test";

/**
 * Gallery screenshots and axe checks (issue #8).
 * CI sets PLAYWRIGHT_BASE_URL to the Vercel preview; locally Playwright builds and starts the
 * app on port 3100, since Next recommends testing production output rather than `next dev`.
 */
const remote = process.env.PLAYWRIGHT_BASE_URL;
const bypassSecret = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
const baseURL = remote ?? "http://localhost:3100";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  // More parallel headless browsers than this makes full-page captures fail intermittently
  // ("Unable to capture screenshot") on a busy machine; 2 matches the CI runner's default.
  workers: 2,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  // Visual-diff baselines (issue #22) come only from CI's Linux runner, so there is one set per
  // viewport and no platform suffix. See docs/05 for regenerating them.
  snapshotPathTemplate: "{testDir}/__screenshots__/{projectName}/{arg}{ext}",
  expect: {
    toHaveScreenshot: {
      maxDiffPixelRatio: 0.001,
      animations: "disabled",
      // Hides the Vercel toolbar that previews inject, so preview and local captures match.
      stylePath: "./e2e/screenshot.css",
    },
  },
  use: {
    baseURL,
    // Ask Vercel previews not to inject their toolbar into automated sessions. CI also sends the
    // project's automation bypass secret, so the run still works if Deployment Protection is ever
    // turned back on (ADR 0017); `x-vercel-set-bypass-cookie` carries it on every later request.
    extraHTTPHeaders: remote
      ? {
          "x-vercel-skip-toolbar": "1",
          ...(bypassSecret
            ? { "x-vercel-protection-bypass": bypassSecret, "x-vercel-set-bypass-cookie": "true" }
            : {}),
        }
      : undefined,
    contextOptions: { reducedMotion: "reduce" },
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "phone-375",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 375, height: 812 },
        isMobile: true,
        hasTouch: true,
      },
    },
    {
      name: "tablet-768",
      use: { ...devices["Desktop Chrome"], viewport: { width: 768, height: 1024 } },
    },
    {
      name: "desktop-1280",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } },
    },
  ],
  webServer: remote
    ? undefined
    : {
        command: "pnpm build && pnpm start --port 3100",
        // #360: with the local stack, the app's own mail (the welcome email) goes to its Mailpit,
        // where e2e/mailbox.ts reads it. A production build sends to Mailpit only when told to.
        // #345: AI import answers from the fake client (src/lib/ai/fakeClaude.ts), so no
        // e2e run ever calls Claude. The fake is refused on a production deployment. #622: AI
        // drafting (Suggest a rationale) is on here too, answered by the same fake client.
        env:
          process.env.E2E_AUTH === "1"
            ? {
                SUPABASE_MAILBOX_URL: process.env.SUPABASE_MAILBOX_URL ?? "http://127.0.0.1:55324",
                AI_IMPORT_FAKE: "1",
                AI_DRAFT_ENABLED: "1",
              }
            : undefined,
        url: baseURL,
        reuseExistingServer: !process.env.CI,
        timeout: 240_000,
      },
});
