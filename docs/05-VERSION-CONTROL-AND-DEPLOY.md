# Version Control & Deployment

Two humans plus agents share one repo. These rules make branches and deploys boring: nothing lands on `main` without a green PR, every PR gets a live preview URL, and every merge to `main` ships to production automatically.

## 1. Repository

- GitHub: `tannernielson27/learn` (private). Default branch `main`.
- Package manager: pnpm (lockfile committed; CI uses `pnpm install --frozen-lockfile`).
- Node version pinned in `.nvmrc` / `package.json#engines` (22.x) so Vercel and both laptops build identically.

## 2. Branching model: trunk-based with short-lived branches

```
main ──●──────●──────●──────●──────●───▶  (always deployable, auto-deploys to production)
        \    /  \   /  \    /
         feat/   fix/   chore/            (branch per story, 1–3 days, deleted after merge)
```

- **`main` is protected.** No direct pushes, even by admins. Changes arrive only through pull requests.
- **One branch per story.** Branch from `main`, name it `<type>/<short-kebab-summary>` where type is one of `feat`, `fix`, `chore`, `docs`, `refactor`, `test`. Examples: `feat/matrix-multiple-choice`, `fix/select-n-cap`, `chore/ci-coverage-gate`. Add the issue number when there is one: `feat/12-bowtie-item`.
- **Keep branches short.** Merge within three days. If a story is bigger than that, split it. Rebase or merge `main` into your branch daily so the PR never drifts.
- **No long-lived `develop` or `release` branches.** Previews on every PR make them unnecessary.
- **Agents follow the same rules.** Each agent works in its own git worktree on its own `feat/*` branch and opens a PR; agents never push to `main`.

## 3. Commits

Conventional Commits, enforced by a `commit-msg` hook (commitlint):

```
<type>(<optional scope>): <imperative summary, ≤72 chars>

<optional body: what and why, not how>
```

Types: `feat`, `fix`, `refactor`, `docs`, `test`, `chore`, `perf`, `ci`. Scopes match folders: `ngn`, `player`, `authoring`, `live`, `ehr`, `ui`, `ci`.

Examples:

```
feat(ngn): add plus-minus scoring with zero floor
fix(player): block the (n+1)th selection in Select N
ci: add coverage gate for src/lib/ngn
```

PRs are **squash-merged**, so the PR title becomes the single commit on `main` and must itself follow the format above. Individual commits on the branch can be messy.

## 4. Pull request flow

1. Open the PR early as a **draft**; fill the template (story, what changed, demo step, screenshots for UI).
2. CI runs automatically: typecheck → lint → unit tests with coverage → build. Vercel posts the preview URL as a comment.
3. Mark **Ready for review**. Request the other human. Agent reviews (`code-reviewer`, etc.) are attached as comments but do not count as approval.
4. Reviewer opens the preview on a phone and a laptop, checks the demo step, approves or requests changes.
5. Author squash-merges. The branch is deleted automatically. Vercel deploys `main` to production.

**Branch protection settings on `main`** (set once in GitHub → Settings → Branches):

- Require a pull request before merging; require 1 approval; dismiss stale approvals on new pushes. **Currently 0 approvals** while the owner is the only member (GitHub never lets authors approve their own PRs); raise it back to 1 the day the collaborator joins.
- Require status checks to pass: `check` (GitHub Actions) and `Vercel` (preview deployment).
- Require branches to be up to date before merging.
- Require conversation resolution.
- Do not allow bypassing the above (applies to admins too).
- Allow squash merging only; auto-delete head branches.

`CODEOWNERS` lists both humans for `*` so either can be requested; `src/lib/ngn/**` and `supabase/**` require review from whoever owns scoring/database (decide in Sprint 0).

## 5. Continuous integration (`.github/workflows/ci.yml`)

One workflow, one required job `check`, runs on every PR and on pushes to `main`:

| Step      | Command                          | Fails when                                                  |
| --------- | -------------------------------- | ----------------------------------------------------------- |
| Install   | `pnpm install --frozen-lockfile` | lockfile out of date                                        |
| Typecheck | `pnpm typecheck`                 | any TS error                                                |
| Lint      | `pnpm lint`                      | ESLint errors (warnings allowed)                            |
| Unit      | `pnpm test -- --coverage`        | any failure; coverage <80% overall or <90% on `src/lib/ngn` |
| Build     | `pnpm build`                     | Next build fails                                            |

From Sprint 1: a second job `e2e` runs Playwright against the Vercel preview URL (using the `deployment_status` event) and uploads screenshots. From Sprint 4: `supabase db lint` and migration dry-run.

**Visual baselines (from Sprint 2).** In CI the `e2e` job also compares each gallery item route with a committed baseline in `e2e/__screenshots__/<viewport>/<type>.png` and fails on more than 0.1% changed pixels; the HTML report in the `gallery-screenshots` artifact shows the expected, actual and diff images. Baselines come only from CI's Linux runner, because fonts render differently on Windows and macOS, so local runs skip the comparison. After a deliberate visual change, regenerate them on your branch and commit the images:

```sh
gh workflow run e2e-baselines.yml --ref <branch>
gh run download <run-id> -n gallery-baselines -D e2e/__screenshots__
```

`e2e` is not a required check, because it runs after Vercel deploys rather than on the PR commit.

Concurrency: one run per branch, newer pushes cancel older runs.

## 6. Deployment (Vercel)

**Setup (once, Sprint 0):**

1. Vercel dashboard → Add New Project → Import `tannernielson27/learn` from GitHub. Framework preset: Next.js. Root: `/`.
2. Production branch: `main`. Leave "Automatically deploy" on for all branches. This gives:
   - **Preview deployment** for every push to every branch/PR at `learn-<hash>-<team>.vercel.app`, with a comment on the PR.
   - **Production deployment** for every merge to `main` at `learn.vercel.app` (custom domain later).
3. Enable "Vercel for GitHub" checks so the preview shows up as a required status check.
4. Add the collaborator to the Vercel project (Hobby allows one member per project; if that blocks, the collaborator gets preview URLs from PR comments, which is sufficient).

**Environments:**

| Env        | Trigger                      | URL                          | Env vars                                              |
| ---------- | ---------------------------- | ---------------------------- | ----------------------------------------------------- |
| Local      | `pnpm dev`                   | localhost:3000               | `.env.local` (git-ignored) copied from `.env.example` |
| Preview    | any PR push                  | per-deploy URL in PR comment | Vercel "Preview" scope                                |
| Staging    | merge to `main`              | staging.learnursing.app      | Vercel "Preview" scope, overridden for branch `main`  |
| Production | the release workflow (§7.16) | www.learnursing.app          | Vercel "Production" scope                             |

Since ADR 0017 (2026-11-10) Vercel's production branch is `production`, not `main`, and only `.github/workflows/release.yml` moves it. A merge to `main` is a preview deployment of branch `main`, which Vercel serves at staging.learnursing.app.

Which Supabase project each one talks to is in [§7.1](#71-which-supabase-project-each-environment-uses).

Rules:

- `.env.example` is committed and lists every variable with a comment. Real values live only in Vercel project settings and each dev's `.env.local`. Adding a variable = update `.env.example` in the same PR and tell the other human to add it in Vercel.
- Public variables are prefixed `NEXT_PUBLIC_`; everything else is server-only.
- Preview and production point at **different** Supabase projects (ADR 0006), so a bad migration on a branch can never touch real class data. See §7.1.

**Rollback:** Vercel → Deployments → previous production deployment → "Promote to Production". Then open a `fix/*` PR, merge it, check it on staging and release it (§7.16). Never force-push `main` or `production`.

## 7. Database (Supabase)

- Schema changes are SQL migrations in `supabase/migrations/`, created with `supabase migration new <name>`, committed in the PR that needs them.
- CI runs the migrations against a throwaway local Supabase (Docker) to verify they apply cleanly.
- Every migration must be backward compatible with the currently deployed app (add columns, don't rename; drop only in a later PR), because the release workflow applies production's migrations before the new app is live, and staging's are applied as `main` deploys (§7.16).
- Nothing is ever changed by hand in the dashboard. The schema exists only in `supabase/migrations/`, which is what makes standing up a new project a replay rather than a rewrite.

### 7.1 Which Supabase project each environment uses

| Env            | Supabase project                                                | How it is wired                                                                        | Demo account                                       | Sample content                             |
| -------------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------- | -------------------------------------------------- | ------------------------------------------ |
| **Local**      | local stack, or the preview project                             | `.env.local`; local stack is `http://127.0.0.1:55321` after `pnpm exec supabase start` | `supabase/seed-demo.sql` (`demo@learn.test`)       | `supabase/seed.sql` via `db reset`         |
| **Preview**    | `learn` — ref `vauokqoyvewtzubqajgh`                            | Vercel "Preview" scope                                                                 | none — clear `DEMO_ACCOUNT_*` in the Preview scope | whatever the two of us have authored there |
| **Production** | its own project — ref `<prod-ref>` _(owner to create; see 7.3)_ | Vercel "Production" scope                                                              | one shared instructor account, created by hand     | loaded once from `supabase/seed.sql`       |

`/api/health` says which one a deployment actually reached:

```json
{ "supabase": "ok", "project": "vauokqoyvewtzubqajgh", "version": "9288d33a1b2c", "ready": false }
```

`project` is the ref parsed out of `NEXT_PUBLIC_SUPABASE_URL`, or `local` for the local stack, or `unknown` when the variable is absent or is not a project URL. The ref is the public part of the URL; no key, URL or error text is ever echoed. `version` is the deployed commit (`local` off Vercel) and `ready` is the one-word answer of the go-live check ([§7.11](#711-go-live-every-owner-step-in-order-and-pnpm-golivecheck-237)). **The demo step for the split is to open `/api/health` on the production URL and on a preview URL and see two different refs.**

### 7.2 Migrations in order

Everything in `supabase/migrations/` today, in filename order — this is the replay list, and a new project must end with every row below. Add a row in the same PR as the migration; a table that silently falls behind the directory is worse than none, because a replay checked against it looks complete when it is not.

| #   | Migration                                       | What it adds                                                                             | On `vauokqoyvewtzubqajgh`? |
| --- | ----------------------------------------------- | ---------------------------------------------------------------------------------------- | -------------------------- |
| 1   | `20260913000000_authoring_schema`               | orgs, profiles, item banks, items, versions, case studies, RLS                           | applied                    |
| 2   | `20260914000000_case_study_steps`               | step items live in the case study's bank; atomic reorder                                 | applied                    |
| 3   | `20260915000000_import_bank_content`            | one-call JSON import                                                                     | applied                    |
| 4   | `20260916000000_bank_folders`                   | nested folders per bank                                                                  | applied                    |
| 5   | `20260919000000_item_tags`                      | tag filtering on the bank page                                                           | applied                    |
| 6   | `20260919110000_start_step_and_rate_limits`     | `start_case_study_step`, per-user rate limit on authoring mutations                      | applied                    |
| 7   | `20260919120600_duplicate_content`              | duplicate an item or a case study                                                        | applied                    |
| 8   | `20260919130000_item_search`                    | full-text search over a bank                                                             | applied                    |
| 9   | `20260919150000_import_into_folder`             | import straight into a folder                                                            | applied                    |
| 10  | `20260919160000_archive_content`                | archive and restore                                                                      | applied                    |
| 11  | `20260919170000_live_sessions`                  | live sessions with a six-character join code (#128)                                      | applied                    |
| 12  | `20260920130000_live_responses_and_aggregates`  | live responses, server-side scoring, per-participant submit limit (#131, #133)           | applied                    |
| 13  | `20260920140000_session_participants`           | join with a display name and no account (#129)                                           | applied                    |
| 14  | `20260921000000_resume_participant_joined_at`   | resume a participant after a reload (#133)                                               | applied                    |
| 15  | `20260921100000_live_view_rate_limit`           | per-participant limit on `POST /api/live/view` (#152)                                    | applied                    |
| 16  | `20260921200000_authoring_limit_at_the_write`   | authoring rate limit enforced at the write, not only in the UI (#123)                    | applied                    |
| 17  | `20260921210000_private_live_channel`           | private Realtime channel with a per-participant token (#149)                             | applied                    |
| 18  | `20260923010000_item_timer`                     | optional per-item timer on a live session (#182)                                         | applied                    |
| 19  | `20260923060000_session_goto`                   | skip an item or go back to one (#183)                                                    | applied                    |
| 20  | `20260923070000_case_study_live_record`         | run a case study live with the patient record on every phone (#184)                      | applied                    |
| 21  | `20260923080000_student_paced`                  | student-paced mode (#185)                                                                | applied                    |
| 22  | `20260924000000_invite_only_signup`             | new accounts get no role; `private.make_instructor` (#204, §7.6)                         | applied                    |
| 23  | `20260924010000_classes`                        | classes, rosters and invite links; completes the invite seam (#205)                      | applied                    |
| 24  | `20260924020000_assignments`                    | assign a bank or case study to a class with a window and attempts (#207)                 | applied                    |
| 25  | `20260924030800_assignment_attempts`            | take an assignment: attempts, autosave, submit, submit at close (#208)                   | applied                    |
| 26  | `20260924040000_assignment_report`              | the author's read of attempt scores for the assignment report (#211)                     | applied                    |
| 27  | `20260924050000_my_assignment_result`           | a student's own score and marks after an assignment closes (#210)                        | applied                    |
| 28  | `20260924060000_assignment_reminders`           | reminder email outbox, class time zone, the pg_cron entry point (#212, §7.8)             | applied                    |
| 29  | `20260925000000_security_guard`                 | RLS on class_removals, anon execute revoked, removal trigger skips cascades (#233)       | applied                    |
| 30  | `20260925010000_shared_rate_limits`             | sign-in, invite and cron limits shared across server instances, keys hashed (#234)       | applied                    |
| 31  | `20260925020000_class_timezone_and_removed`     | class time zone set in the app; removed students in the assignment report (#242)         | applied                    |
| 32  | `20260925030000_student_history`                | a student's closed assignments with their own attempts, for History (#238)               | applied                    |
| 33  | `20260925040000_practice_shares`                | share a bank with a class for practice; the graded-reuse warning (#240)                  | applied                    |
| 34  | `20260925050000_rate_limit_sweep`               | a pg_cron job sweeps expired shared rate-limit rows every 5 minutes (#248, §7.8)         | applied                    |
| 35  | `20260925060000_student_steps`                  | a student's own marks by CJMM step on closed assignments, for Your steps (#239)          | applied                    |
| 36  | `20260925070000_practice`                       | practice runs and responses on a shared bank, scored one item at a time (#241)           | applied                    |
| 37  | `20260926000000_practice_run_items`             | a practice run records its items and their published content when it starts (#271)       | applied                    |
| 38  | `20260926010000_sample_published`               | the sample bank imports published, in one call for one import unit (#283)                | applied                    |
| 39  | `20260926020000_perf_org_fk_indexes`            | composite indexes for RLS and FK lookups on items and participants (#301)                | applied                    |
| 40  | `20260928000000_scored_reveal`                  | the key an answer was scored with is stored beside its score, for the reveal             | applied (2026-09-29)       |
| 41  | `20261006000000_self_serve_instructors`         | a workspace for each self-registered teacher; the onboarding record (#355)               | applied (seen 2026-10-08)  |
| 42  | `20261006010000_class_join_code`                | an eight-character class code to type; Replace the link replaces it too (#356)           | applied (seen 2026-10-08)  |
| 43  | `20261009000000_student_multi_workspace`        | one student account in classes of more than one workspace; `my_classes` names each       | applied (2026-10-09)       |
| 44  | `20261009010000_workspace_invites`              | a teacher invites a colleague into their own workspace: invitations and members          | applied (2026-10-09)       |
| 45  | `20261010000000_workspace_follow_ups`           | only an author reads their org row; three invitations per address in 24 hours            | applied (2026-10-13)       |
| 46  | `20261011000000_workspace_remove_and_move`      | a founder removes a colleague; a teacher moves by accepting an invitation                | applied (2026-10-13)       |
| 47  | `20261011010000_practice_workspace_name`        | a practice bank's workspace name; a number per workspace in a student's class list       | applied (2026-10-13)       |
| 48  | `20261012000000_workspace_sweep`                | the sweep of abandoned workspaces; a dry run until the owner turns it on (§7.13)         | applied (2026-10-13)       |
| 49  | `20261013000000_drop_open_state_policy`         | drops the last open policy on `live.session_public_state` (#178)                         | applied (2026-10-13)       |
| 50  | `20261013120000_open_session_view`              | one round trip for a phone to read the room (#407)                                       | applied (2026-10-14)       |
| 51  | `20261014000000_library_folders`                | library folders that hold quizzes, one tree per workspace (#411)                         | applied (2026-10-14)       |
| 52  | `20261014200000_assignment_record_column_grant` | a take-home case study's full patient record leaves the student's client (#335)          | applied (2026-10-14)       |
| 53  | `20261014300000_move_between_quizzes`           | move questions between quizzes, and turn an in-quiz folder into a quiz (#417)            | applied (2026-10-14)       |
| 54  | `20261015000000_ai_import`                      | AI import batches, staged entries, a monthly cap per workspace, a private bucket         | applied (2026-10-15)       |
| 55  | `20261015005000_ai_import_segments`             | each chunk's segment answer; one staged entry per place; a batch's source matter (#343)  | applied (2026-10-15)       |
| 56  | `20261015010000_ai_import_commit`               | import a reviewed batch at once, discard it, sweep open batches after 7 days (#348)      | **not applied**            |
| 57  | `20261016010000_room_count`                     | the waiting-screen count is stored on the session, from the host's roster (#426)         | **not applied**            |
| 58  | `20261021000000_quiz_order`                     | one order per quiz for questions and case studies; whole-quiz runs follow it (#468)      | **not applied**            |
| 59  | `20261022000000_quiz_case_studies_live`         | a whole-quiz live session plays each case study in place, with its record (#469)         | **not applied**            |
| 60  | `20261022010000_quiz_case_studies_assign`       | a whole-quiz assignment plays each case study in place, with its record (#470)           | **not applied**            |
| 61  | `20261023020000_practice_missed`                | practise only the questions missed in a practice run or a released assignment            | **not applied**            |
| 62  | `20261024000000_class_live_sessions`            | a live session can be started for a class; a signed-in member of it is linked (ADR 0013) | **not applied**            |
| 63  | `20261025010000_student_live_results`           | a student reads their own ended live session results; live answers count toward steps    | **not applied**            |
| 64  | `20261027000000_billing`                        | workspace billing state, free-access grants, trials, Stripe events; nothing enforced yet | **not applied**            |
| 65  | `20261028000000_beta_passes`                    | owner-issued beta passes and their redemption into a beta grant; nothing enforced yet    | **not applied**            |
| 66  | `20261102000000_trial_use_once`                 | one trial record per Stripe subscription (#518 follow-up)                                | **not applied**            |
| 67  | `20261103000000_billing_enforcement`            | write policies and functions refuse a workspace without access when `enforced` (#521)    | **not applied**            |
| 68  | `20261110000000_device_gate`                    | the staging device gate's passkeys and invite links; empty on production (ADR 0017)      | **not applied**            |
| 69  | `20261126000100_question_stats_reads`           | a teacher reads a quiz's counted scored answers for question statistics (#616)           | **not applied**            |
| 70  | `20261126000200_class_progress_trend`           | a class's results per activity by step and client needs category (#618)                  | **not applied**            |
| 71  | `20261126000300_ai_usage_kind`                  | a reservation's kind, so import and AI drafting share one monthly cap (#621, ADR 0018)   | **not applied**            |
| 72  | `20261126000400_review_entries`                 | a student's review list from practice and released assignments, and review runs (#627)   | **not applied**            |
| 73  | `20261201000100_ai_drafted_marks`               | author-only 'Drafted with AI' marks on items and versions; Duplicate keeps them (#622)   | **not applied**            |
| 74  | `20261201000200_review_from_live_sessions`      | questions missed in a student's ended class live sessions join the review list (#629)    | **not applied**            |
| 75  | `20261202000100_ai_variants`                    | author-only variant columns on items; an unconfirmed key never publishes (#623)          | **not applied**            |
| 76  | `20261203000100_plans`                          | plans and teacher caps; invites read the cap (#659)                                      | **not applied**            |
| 77  | `20261204000300_offer_codes`                    | single-use semester codes; a paid one-time Checkout grants 5 months (#663)               | **not applied**            |
| 78  | `20261204000200_program_grants`                 | owner-issued Program trials and contracts by founder address; service role only (#664)   | **not applied**            |
| 79  | `20261205000100_access_reminders`               | reminders before a pass, Program trial or contract ends; daily pg_cron job (#665, §7.8)  | **not applied**            |
| 80  | `20261206000100_program_founder_confirmed`      | a Program grant finds only a confirmed founder address (#664 follow-up)                  | **not applied**            |
| 81  | `20261207000100_email_log`                      | a log row per app email, the do-not-send list; addresses blanked at 180 days (#684)      | **not applied**            |
| 82  | `20261207000200_platform_owners`                | platform owners, the owner's People list and Add a person, service role only (#687)      | **not applied**            |
| 83  | `20261207000300_audit_events`                   | append-only audit log, the owner's per-person actions and History, owner digest (#688)   | **not applied**            |
| 84  | `20261207000400_owner_grants`                   | free access and Program from the People page, through #664's functions; audited (#689)   | **not applied**            |
| 85  | `20261208000100_account_profile`                | school, program type, student band and time zone on profiles, own row only (#703)        | **not applied**            |
| 88  | `20261208000400_account_deletion`               | delete your account after 14 days; the lock and a daily job (#708, §7.8)                 | **not applied**            |

Rows 81–84 are reserved for S18 (ADR 0021): main took 20261206000100 and row 80 for #692, so the S18 migrations moved to 20261207.

Checked 2026-09-24 with `pnpm exec supabase migration list --linked`: rows 1–38 are applied to `vauokqoyvewtzubqajgh`, local and remote histories match (rows 4–21 were pushed on 2026-09-22 and 23, row 22 straight after #214 merged, row 23 straight after #220, row 24 straight after #222, row 25 straight after #224, row 26 straight after #226, row 27 straight after #228, row 28 straight after #230, row 29 straight after #245, row 30 after #247 and row 31 after #251 and row 32 after #254 and row 33 after #255 and row 34 after #257 and row 35 after #258 and row 36 after #261, all on 2026-09-24; the owner pushed row 37 (#284) on 2026-09-26, about a day after its merge, because the permission classifier refused the orchestrator's push, and row 38 straight after #286 the same day). Checked 2026-09-26. Re-run that command before trusting this column; a new row is **not applied** until someone pushes it.

> **Row 62 goes before its app (ADR 0013, `feat/class-live-sessions`).** Unlike the rows pushed straight after their merge, push `20261024000000_class_live_sessions` **before** the pull request merges, because merging deploys the app: check out the branch, `pnpm exec supabase db push` (the output must name only this migration), then merge. The app needs it: the app names `start_session`'s `target_class` and `join_session`'s `joining_profile`, and calls `class_session_for_member` and `participant_link`, none of which exist before it, and a signed-in student could not join a live session at all. The app that is deployed now keeps working once it is pushed (both functions keep their old calls). Check: `select pg_get_function_identity_arguments('public.join_session'::regproc);` reads `target_session uuid, chosen_name text, joining_profile uuid`. **Push it outside class time.** Building `participants_session_profile_key` (a unique index on `participants`, made without `concurrently`, because a migration runs in a transaction) holds a lock that blocks every insert and update on `participants` until it is built: while it builds, no one can join a live session and no phone is marked seen. On today's table that is moments, but a student joining at that moment waits or sees "Joining is not working just now", so push when no live session is running.

> **Row 63 goes after row 62 and before its app (ADR 0015, `feat/student-live-results`).** Push it only once `20261024000000_class_live_sessions` is applied, and before the pull request merges: the student home calls `my_live_results` and `my_live_step_marks` on every load, so on a database without them the Live sessions section and Your clinical judgment steps both say they did not load. Check: `select proname from pg_proc where proname like 'my_live_%' order by 1;` names `my_live_result`, `my_live_results` and `my_live_step_marks`. It builds one partial index on `participants` (`participants_profile_id_idx`, without `concurrently`), which blocks inserts and updates on `participants` while it builds, so push it outside class time, as row 62.

> **Row 67 changes nothing until enforcement is turned on (#521).** It adds `private.write_allowed()` and restrictive write policies beside the existing ones; each is true while `private.billing_config.enforced` is false, which it is until §7.15 step 11. It also makes the workspace sweep skip any workspace with a billing row or a grant, and refuses an invitation to a founder whose workspace has a live subscription (`has_subscription`). Push it after rows 64 to 66, from `main` after the pull request merges (the app deployed before it calls nothing it adds): `pnpm exec supabase db push`, and the output must name only the rows not yet applied. Check: `select count(*) from pg_policies where policyname like 'billing: % needs access';` is 32, and `select enforced from private.billing_config;` is still `false`.

> **Row 69 is read-only and can go any time after it merges (#616).** It adds two functions (`quiz_question_marks`, `question_answers`) and one index, `attempt_responses_item_id_idx`, built without `concurrently`, which blocks writes to `attempt_responses` (assignment autosave and submit) while it builds; on today's table that is moments, but push it outside an open assignment's busy hour. Check: `select proname from pg_proc where proname in ('quiz_question_marks', 'question_answers');` names both.

> **Row 72 may go before or after its app (#627).** Until it is pushed, the student home's one new call (`fill_review_from_assignments`) fails, is logged as `[review] filling the list from assignments failed`, and the home loads as before; practice answers are recorded as before and only start filling the list once it is pushed. Nothing reads the list on screen until #628.

> **No standing drift.** The existing hosted project is current. The separate production project (§7.3) does not exist yet and will need every row replayed when it is created.

### 7.3 Standing up a fresh project (the production split)

Run from the repo root, on a machine with the repo checked out. Steps 1–2 and 6 are dashboard work; the rest is copy-pasteable.

1. **Create the project.** Supabase dashboard → New project. Region `us-east-1` (same as `learn`). Either a paid plan on the existing organization or a second organization on the free tier — the free tier allows two active projects per organization and one is already taken. Name it `learn-prod`. Save the database password; it is shown once.
2. **Copy the ref.** Project Settings → General → Reference ID. It is the `<prod-ref>` below and the first label of the project URL, `https://<prod-ref>.supabase.co`.
3. **Replay every migration, in filename order.** `db push` applies exactly the files in `supabase/migrations/`, oldest first, and records each one; it never edits anything by hand.

   ```sh
   git switch main && git pull
   pnpm install --frozen-lockfile
   pnpm exec supabase login                       # opens a browser once
   pnpm exec supabase link --project-ref <prod-ref>
   pnpm exec supabase db push                     # prompts with the list before applying
   pnpm exec supabase migration list              # every row in 7.2 present, local and remote
   ```

4. **Load the sample content, then create the demo user — in that order.** `seed.sql` creates the org that `private.make_instructor` puts the first instructor into; promoting someone before it would make an empty org of its own.

   ```sh
   # <db-uri>: dashboard > Project Settings > Database > Connection string. Take the direct
   # connection or the SESSION pooler (port 5432), not the transaction pooler (6543) — seed.sql
   # is one multi-statement file. Paste the password from step 1; never commit it, and keep it
   # out of shell history (a leading space, or read it from an environment variable).
   psql "<db-uri>" -v ON_ERROR_STOP=1 -f supabase/seed.sql
   ```

   `seed.sql` is generated from the fixtures and is safe to run once on an empty project. It inserts one org, one published "Samples" bank, every canonical item, the Trend item and the sample case study. Running it twice fails on the fixed ids, which is the point.

5. **Create the demo account — production only.** Dashboard → Authentication → Users → Add user. Email `demo@learn.app` (any address you control), a long random password, **Auto Confirm User on**. Then make it an instructor with the one line in §7.6 — since #204 a new account has no role until you do. Never run `supabase/seed-demo.sql` against a hosted project: its password is public and local-only.

   **An instructor for the shared workspace is created here too.** Since Sprint 13 anyone can sign up at `/sign-up` (ADR 0009, #361), and a teacher who does gets a workspace of their own; a colleague who should share the seeded workspace is added by hand instead. Add user with their address and **Auto Confirm User on** — no password is needed, they sign in from the emailed link — then run the §7.6 line for that address, then tell them to ask for a link. The sign-in form itself still creates no account (#139): an address that has none is answered exactly like an address that has one and is simply never mailed. That silence is deliberate, because any other answer there would say aloud which addresses have accounts.

6. **Point Vercel Production at it.** Vercel → project → Settings → Environment Variables, **Production scope only**:
   - `NEXT_PUBLIC_SUPABASE_URL` = `https://<prod-ref>.supabase.co`
   - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` = the `sb_publishable_…` key from Project Settings → API Keys (never the `sb_secret_…` one)
   - `DEMO_ACCOUNT_EMAIL` / `DEMO_ACCOUNT_PASSWORD` = the user from step 5
   - `SUPABASE_JWT_SIGNING_KEY` = this project's JWT signing key (#149; `.env.example` says which key and where). Server only. The Preview scope needs its own, from the preview project.
     Leave the Preview scope pointing at `vauokqoyvewtzubqajgh`, with `DEMO_ACCOUNT_*` empty there.
7. **Redeploy and check.** Vercel → Deployments → latest production → Redeploy (env vars only apply to a new build). Then open `/api/health` on the production URL and on any preview URL: two different `project` refs, both `"supabase": "ok"`.
8. **Make Realtime private-only (#149), once the private-channel code is deployed.** Dashboard → Realtime → Settings → turn **Allow public access** off, in both projects. Every live-session channel is private from #149 on; this makes Realtime refuse a public channel on any topic. Never add `live` to the Data API's exposed schemas while you are in the dashboard: that is what keeps `live.session_public_state` unlistable.

### 7.3a The production split with real data: restore, do not replay (#515)

§7.3 stands up an **empty** project. Production is not empty: real classes ran from 2026-10-27, so `vauokqoyvewtzubqajgh` holds teachers, students, rosters, attempts, beta passes, grandfathered grants and billing rows. Replaying migrations and loading `seed.sql` would leave all of that behind. The split is therefore a **restore of the nightly backup** (§7.10) into the new project, followed by a short cutover. Afterwards `vauokqoyvewtzubqajgh` serves previews only.

**Pick a quiet hour.** Anything written to the old project between the dump (step 3) and the redeploy (step 8) is lost: an answer, a new class, a sign-up. Choose a time with no class and no assignment closing, and tell teachers. The whole cutover is about 30 minutes. Everyone signs in again afterwards, because the new project signs tokens with its own key.

1. **[ ] Create `learn-prod`.** §7.3 steps 1 and 2 only. **Do not** run `db push` and do not load `seed.sql`: the backup brings the schema, the data and the migration history. Pick the compute size now (#405: only **Large** carried a 100-person session; Small is enough between classes).
2. **[ ] Set up its Auth before anyone can reach it.** The database does not carry these, so copy each from the old project's dashboard to the new one's:
   - Authentication → **URL Configuration**: Site URL `https://www.learnursing.app`, and the same redirect list as the old project (`https://www.learnursing.app/**`, `https://learnursing.app/**`). A wrong Site URL is the silent fallback of #304: invite links quietly point at the wrong place.
   - Authentication → **Emails** → SMTP (Resend, §7.7) and every email template.
   - §7.12 steps 3 and 4: sign-up off, anonymous sign-ins off, minimum password length 8.
   - Realtime → Settings → **Allow public access** off (§7.3 step 8).
3. **[ ] Take a fresh backup.** At the start of the quiet hour: `gh workflow run db-backup.yml`, then `gh run watch`. It must end green. This is the copy the new project starts from; the nightly one is hours old.
4. **[ ] Restore it into `learn-prod`.** §7.10 steps 4 and 5.1–5.4 exactly, `prepare` step included. Then, in the new project's SQL Editor, check that the counts match the old project's:

   ```sql
   select (select count(*) from auth.users) as users, (select count(*) from public.orgs) as workspaces,
          (select count(*) from public.classes) as classes, (select count(*) from public.assignment_attempts) as attempts,
          (select count(*) from public.access_grants) as grants, (select count(*) from public.workspace_billing) as billing;
   select count(*) from information_schema.role_table_grants
    where grantee = 'anon' and table_schema = 'public' and privilege_type = 'TRUNCATE';   -- must be 0
   select livemode, enforced from private.billing_config;                                 -- false, false
   ```

5. **[ ] Its scheduled jobs.** §7.8 steps 3 and 4 in the new project, with the URL `https://www.learnursing.app/api/cron/assignment-reminders` and the **same** `CRON_SECRET` already in Vercel Production (Vault is not in the backup). Then in the **old** project unschedule every job, so previews never send real reminders: `select cron.unschedule(jobname) from cron.job;`.
6. **[ ] Point Vercel Production at it.** §7.3 step 6: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` and `SUPABASE_JWT_SIGNING_KEY`, all from `learn-prod`, **Production** scope only. Preview keeps the old project's values.
7. **[ ] Point the nightly backup at it.** `gh secret set PROD_DB_URL` with `learn-prod`'s session pooler string (§7.10 step 2). Otherwise the backup keeps dumping the old project.
8. **[ ] Redeploy and check.** Vercel → Deployments → latest production → **Redeploy**. Then:
   - `/api/health` on `https://www.learnursing.app` and on any preview name two different `project` refs, both `"supabase": "ok"`.
   - `pnpm golive:check -- --url https://www.learnursing.app --project-ref <prod-ref>` passes.
   - Sign in as a teacher: classes, quizzes and results are there. A student signs in and sees their assignments.
   - `gh workflow run db-backup.yml` against the new `PROD_DB_URL` ends green.
9. **[ ] Tell the code which project is production.** Claude adds `<prod-ref>` to `PRODUCTION_REFS` in `scripts/load-live/safety.mjs`, so a load test refuses the new project by its ref. The old ref stays on the list until step 10 is done, because it still holds real people's data.
10. **[ ] Empty the old project of real people.** Once production has run on `learn-prod` for a week without a problem, the old project's copy of real accounts and answers is only a liability: previews, sandbox keys and test runs all reach it. Claude writes the scrub as a migration-free script and runs it on the local stack first; the owner runs it on `vauokqoyvewtzubqajgh`. Until then, keep treating previews as if they were production.

**If something goes wrong before step 8:** nothing has changed for anyone. Production still points at the old project, which was never written to. Delete `learn-prod` and start again. **After step 8:** put the six Production variables back to the old project's values and redeploy; anything written to `learn-prod` in between is then the only thing lost.

Once step 8 passes, §7.15's rule that no Stripe key goes into Preview can relax to "sandbox keys only, never live", because previews no longer reach real workspaces. Do not add them until step 10 is done.

### 7.4 Catching an existing project up

**Environment variables first.** A variable added to the app after a project was set up is not added by `db push`. Since #149, the student page needs `SUPABASE_JWT_SIGNING_KEY` in every Vercel scope, each with its own project's key (`.env.example` says which key and where), and each project needs Realtime's **Allow public access** turned off once the private-channel code is deployed (§7.3 step 8). Set the variable before the deploy that ships #149, or students cannot open a session.

Same `db push`, against the project that is behind. It applies only what is missing, in filename order.

```sh
pnpm exec supabase link --project-ref vauokqoyvewtzubqajgh
pnpm exec supabase migration list    # shows local-only rows: the drift in 7.2
pnpm exec supabase db push
pnpm exec supabase migration list    # local and remote now agree
```

If `migration list` disagrees about a migration that is genuinely already applied (row 4 above is the likely one), `supabase migration repair --status applied <version>` records it without re-running it. Never hand-edit the schema to make the list agree.

### 7.5 Verifying a replay before it touches anything hosted

A clean replay onto an empty database is a one-liner locally, and it is how any change to the list in §7.2 gets checked:

```sh
pnpm exec supabase start        # Docker Desktop must be running
pnpm exec supabase db reset     # drops, recreates, applies all migrations in order, then seeds
```

`db reset` prints each migration as it applies it and stops at the first failure. It also runs `seed.sql` and `seed-demo.sql`, so a green run proves the sample content and the local demo account still load against the current schema. Afterwards `pnpm db:types` regenerates `src/lib/supabase/database.types.ts`; CI fails if the committed file differs.

### 7.6 Adding a colleague: by invitation in the app, or on the owner's People page

> **ADR 0021 replaces the by-hand steps below once S18 ships**: the owner adds and removes people in the shared workspace on the owner-only People page (`/owner/people`, #687, #688), which emails them, and `make_instructor` is kept one release as a fallback. Until then, follow this section.

Accounts are self-serve since Sprint 13 (ADR 0009, #361): a teacher signs up at `/sign-up` and gets a workspace (org) of their own, and a student signs up there or through a class invite and joins a class by link, QR code or class code. None of that needs the owner. The owner steps that open sign-up are in §7.12 (#359): the Turnstile widget and its two variables, and the hosted Auth settings.

**What the app does now (ADR 0010).** A teacher in a workspace they made by signing up adds a colleague themselves, with no owner step:

1. On **Item banks → Workspace** (`/author/workspace`) they type the colleague's address and press **Send invitation**. The inviter's own address must be confirmed first (the link in their welcome email).
2. The colleague gets an email with a link, `/w/<token>`, that lasts 7 days and works only for that address. With no account they choose a name and a password on that page; with an account that has no role they sign in and press **Join workspace**. Either way they become a teacher (instructor) in the inviter's workspace and share everything in it.
3. The page lists the members and the invitations still pending, each with **Revoke** and **Resend**. Resend revokes the earlier link and emails a new one.

The limits, all enforced in the database (`20261009010000_workspace_invites`): 10 members and 10 pending invitations per workspace, 5 invitations per teacher per 24 hours (a resend counts), and 50 invitation emails an hour for the whole deployment. An account that is already a student is refused and told why; it needs another address. An account that already teaches is covered below. This needs migration 44 pushed to the hosted project (§7.2); until then the Workspace page cannot load its members and no invitation can be made.

**What is still by hand.**

- **The shared workspace.** Nobody can be invited into the shared LeaRN workspace, the one `seed.sql` made: it has AI import on, so who joins it stays the owner's decision. Its Workspace page shows the members and says so. The owner adds a teacher there on the People page (below); `make_instructor` stays as the fallback.
- **Removing a colleague from the shared workspace.** On the owner's People page since #688 (below): **Remove from the shared workspace** on their row.
- **A workspace whose founder is gone.** Only the founder can remove (below). If the founder's account is deleted, `orgs.founder_id` becomes null and nobody in the app can; naming a new one is `update public.orgs set founder_id = '<profile id>' where id = '<org id>';`, for a profile that is an instructor of that workspace.
- **Moving a teacher out of the shared workspace**, handing a workspace to another founder, and raising a workspace past 10 members: not available.
- **Deleting an emptied workspace.** A workspace whose last teacher moved away is marked (`orgs.emptied_at`) and kept, with everything in it. Nothing sweeps it yet; ADR 0009 says what a sweep must do first.

**Removing a colleague, and moving between workspaces (ADR 0011).** Both need migration 46 pushed to the hosted project (§7.2). Until then the Workspace page marks no founder and shows no Remove, and a teacher who opens an invitation is told moving is not available yet; everything else works as above.

1. **Remove.** The teacher who started a self-registered workspace sees "Started this workspace" on their own row and **Remove** on every other. Confirming takes the colleague out at once and puts them in a new, empty workspace of their own, as if they had just signed up. What they made stays. A live session they were hosting ends, invitations they had sent that nobody accepted are revoked, and so is any invitation into the workspace still waiting at their own address. They are signed out everywhere and sign in again with the same password. Removal is not a ban: any teacher still in the workspace can invite them back.
2. **Move.** A teacher who already has a workspace and opens an invitation is shown the workspace they would leave, with a count of its item banks and classes, and a box to tick. They are refused instead, with the reason, when they teach in the shared workspace, when they started their workspace and other teachers are still in it, or when they are its only teacher and it still has a student in a class, an assignment that has not closed or a live session that has not ended. Nothing in the workspace they leave is deleted or comes with them. Their other browsers are signed out. A workspace left with no teacher takes no new student: its class links and codes answer as a link that leads nowhere.

**Add a person: the owner's People page (#687, ADR 0021).** This replaces Dashboard → Add user and `make_instructor` for the shared workspace, and adds a second destination: a teacher with a workspace of their own and free access. It needs row 82 pushed (§7.2) and the owner step below.

1. **Owner step, once, after row 82 is pushed.** Dashboard → SQL Editor, in each project, with the owner's own sign-in address:

   ```sql
   insert into private.platform_owners (profile_id, note)
   select id, 'owner' from auth.users where lower(email) = lower('<owner address>')
   on conflict (profile_id) do nothing;
   ```

   Nothing in the app adds or removes an owner; this table is written only here. A second owner is a second run with their address; removing one is `delete from private.platform_owners where profile_id = (select id from auth.users where lower(email) = lower('<address>'));`. Being an owner is not the workspace `admin` role and gives nothing inside a workspace.

2. **Open `/owner/people`** (signed in as the owner: **People** in the account menu on any teacher page). Anyone else, signed in or not, gets the ordinary not-found page. The page lists every account: address, name, role, workspace (marked shared), access, whether the address is confirmed, sign-up, last sign-in and the latest email with its status. The search box matches an address or a name.
3. **Add a person:** their address, their name, and where they go: **Teacher in the shared LeaRN workspace**, or **Teacher with their own workspace and free access** (then a reason, kept on the grant). Changes need a sign-in within the last 15 minutes (the session's own authentication time, the access token's `amr`); an older one is asked to sign in again and comes back to the page. 30 adds or resends an hour per owner.
4. The app makes the account (confirmed for Auth, no password, marked unconfirmed for the app) or finds the one the address already has, and `owner_add_person` puts it there: the shared workspace exactly as `make_instructor` does, or a new self-registered workspace named after them, founded by them, with an `exempt` access grant (`granted_by` `owner:<owner's profile id>`). It refuses a student's address and an account that already teaches anywhere else, and says so; nothing changes. An account the app made for a refused add is deleted again.
5. They get an email (kind `owner_invite` in the email log) with a link on the canonical origin: it signs them in, asks them to choose a password, then opens the library. If the email does not send, the page says **Added, but the email did not send** and offers **Send again**; the account is already where it should be.

**Per-person actions and History (#688, ADR 0021 §1 and §4).** They need row 83 pushed (§7.2). Under each person on People, **Actions** opens what the owner can do to them; each button opens a confirm step that says what it does, and only that step's own button acts. Like Add a person, each needs a sign-in within the last 15 minutes and counts against the same 30 an hour, and each is written to the audit log (`private.audit_events`), which nothing can change or delete afterwards. The answer is a sentence under the row.

- **Resend invite** (teachers): the Add a person email again, with a new link (#687's Send again).
- **Send sign-in link** and **Send password reset** (everyone): an email from the app (kind `sign_in` or `reset` in the email log) with a link on the canonical origin that signs them in once, within the hour; the reset then asks for a new password. An address on the do-not-send list gets nothing, and the answer says so. The audit row is written first: if it cannot be, nothing is sent.
- **Make admin** and **Make teacher**: between `instructor` and `admin` only; a student is never changed, and the last admin of a workspace stays an admin. An admin is still a teacher and unlocks nothing new (ADR 0021).
- **Remove from the shared workspace** (a teacher there, not an admin: make them a teacher first): the founder's Remove of ADR 0011 (below), done by the owner. They get a new, empty workspace of their own; what they made stays in the shared one; a live session they host ends; their pending invitations, and any invitation back in waiting at their own address, are revoked; and every session of theirs is deleted, which signs them out everywhere at once (the access token a browser holds lapses within the hour, and every request already reads where they are).
- **Clear do-not-send** (when their latest email bounced, was marked as spam or was not sent): takes their address off `private.email_suppressions`. Only once the address has been fixed.
- **History**: every email the log has for them and every audit event about them, newest first, times in the owner's own time zone. Reading it needs no recent sign-in.

**Free access (#689, ADR 0021 §7).** It needs row 84 pushed (§7.2). People now has a **Free access** section above Everyone: every workspace with an active grant (the shared one, beta, grandfathered, owner-given exempt, Program trials and contracts; a semester pass is paid for and left out), soonest end first and open-ended last, with who started it, who gave it, why, and a contract's reference. On the row of a person who started their own workspace, and on that workspace's line in Free access, are its buttons. Each opens a confirm step with the fields it needs, needs a sign-in within the last 15 minutes, counts against the same 30 an hour, and is written to the audit log by the database in the same transaction as the change.

- **Give free access**: beta access or grandfathered free access, an optional last day, and a reason (required). The grant is the row a beta pass's link writes (no plan, 10 teachers), with `granted_by` `owner:<owner's profile id>`. Refused, with a sentence, for a workspace that already has an active grant of any kind or a subscription that counts. Exempt is never given here: it stays the shared workspace's and Add a person's.
- **Give a Program**: a **Program trial** (30 days, once per workspace, a band) or a **Program** (a band, an optional first day, a last day and a contract reference, replacing an open trial). It calls #664's `grant_program_trial` and `grant_program` with the founder's address, so the rules and the answers are the script's; `granted_by` is `program:owner:<owner's profile id>`. A workspace with a counting subscription is refused here; replacing one is still `pnpm program contract ... --replace-subscription` (below).
- **Extend** (a Program): a new last day, through #664's `extend_program`.
- **Revoke**: ends that grant now; a Program trial and contract end together through #664's `revoke_program`. Nothing is deleted. The shared workspace's grant and a semester pass are never revoked here. It emails nobody unless **Tell them** is ticked.

Giving and extending email the person who started the workspace (kind `access_granted` in the email log; ending, `access_revoked`), from a template in the repository with a link to their workspace page: free access is named only as free access, a Program with its last day and its teachers, and no email names a price, beta or grandfathered. The change stands whether or not the email sends, and the answer says which. `scripts/beta-pass.mjs` and `scripts/program.mjs` stay as the fallback (§7.15).

Changes made elsewhere are in the audit log too: a founder's Remove (`workspace_member_removed`), a teacher moving by invitation (`workspace_moved` and `workspace_invite_accepted`), a role changed in the SQL editor (`role_changed`, by the system), and each Add a person. To read it from the SQL editor: `select created_at, actor_kind, action, subject_profile_id, detail from private.audit_events order by id desc limit 50;`

**The fallback for one release: `make_instructor` in the SQL editor (#204).** A new account, however it was made, gets a profile with **no org and no role**: it can sign in, lands on the welcome page, and row level security shows it nothing. Do this before the colleague signs up as a teacher: `make_instructor` puts an account in the shared workspace only if it has no workspace yet, so one that has already set up its own stays where it is. Adding one by hand is two steps, and the person gets no email from either:

1. Dashboard → Authentication → Users → **Add user**, their address, **Auto Confirm User on**.
2. Dashboard → SQL Editor, in the same project:

   ```sql
   select private.make_instructor('person@example.com');
   ```

It finds the account by address (any letter case), puts it in the org (`seed.sql`'s, or a new "LeaRN" org on a project that has none) and makes it an instructor. An admin stays an admin, running it twice is harmless, and an address with no account is an error rather than a silent success. A student's address is refused too, so a typo cannot hand a student the answer keys. It runs only from the SQL editor: no API role (`anon`, `authenticated`, `service_role`) may call it. The person reloads and lands on the author home. ADR 0021 drops it after one release with the People page.

To check who is what: `select u.email, p.role from auth.users u join public.profiles p on p.id = u.id order by u.email;`

**Passwords.** Everyone can sign in with an email address and a password. An instructor has none until they choose one: on the sign-in page, **Forgot your password?** emails them a link and then asks for a password. If email is not reaching them at all, give them a starting password yourself, in the SQL editor, and tell it to them some other way; it is the same hashing `supabase/seed-demo.sql` uses on the local stack:

```sql
update auth.users
   set encrypted_password = extensions.crypt('a-starting-password', extensions.gen_salt('bf'))
 where lower(email) = lower('person@example.com');
```

They sign in with it, then change it under **Password** at the top of the page, which also signs out every other device. Use at least 8 characters, and set **Minimum password length** to 8 in Authentication → Sign In / Providers → Email: the site's own rule does not cover calls made straight to Supabase Auth. Students never need this: a class invite link asks them for a password as they join.

Existing accounts were not changed by #204: the demo account and every current instructor keep their role. From #205 on, a student joins through an instructor's class invite, which sets `app_metadata.learn_invite` server-side; never set a role through `user_metadata`, which the person can write themselves.

A class invite never demotes anyone. An instructor who opens one is told they already are one; an account with no role that joins becomes a student, and `make_instructor` then refuses it (remove it from its classes and set the role by hand if that was a mistake). To see a class's roster from the SQL editor: `select u.email, c.name from public.class_members m join public.classes c on c.id = m.class_id join auth.users u on u.id = m.profile_id order by c.name, u.email;`
Removing a student from a roster is recorded in `private.class_removals`, so the invite link they still hold will not let them back in. To let a removed student rejoin, delete their row in the SQL editor, then send them the link again: `delete from private.class_removals where profile_id = (select id from auth.users where lower(email) = lower('student@example.com'));`

### 7.7 Email through Resend from learnursing.app (#206)

> **ADR 0021 replaces the GoTrue templates below once S18 ships**: every email, the sign-in link and code, password reset and class invite included, leaves from the app's Resend mailer, is logged in `private.email_log`, and a signed Resend webhook records bounces and complaints (#684 to #686). The GoTrue templates stay one release as a fallback, then are removed. Until then, follow this section.

> **Status 2026-11-16:** sending moved from `info.tannernielson.com` to `learnursing.app`. Both Supabase projects send Auth mail as `LeaRN <noreply@learnursing.app>`, tested with a delivered recovery email from each. Vercel `EMAIL_FROM` is set for Production and Preview and takes effect on the next deploy. Keep the old Resend domain until a production deploy has sent app mail from the new sender, then delete it and the `learn-production` key, which only sends from the old domain.

**Mail for people is separate from mail for the app.** Zoho Mail hosts the mailboxes (`tanner@`, plus the groups `support@` and `info@`, which accept mail from anyone). Resend sends the app's mail as `noreply@`, which has no mailbox. DNS lives at Vercel (the domain's nameservers), and these records are what make both work. Leave them alone when editing DNS:

| Name                | Type  | Value                                                  | For                    |
| ------------------- | ----- | ------------------------------------------------------ | ---------------------- |
| `@`                 | MX    | `mx.zoho.com` 10, `mx2.zoho.com` 20, `mx3.zoho.com` 50 | Zoho inbound           |
| `@`                 | TXT   | `v=spf1 include:zohomail.com ~all`                     | SPF for Zoho           |
| `@`                 | TXT   | `zoho-verification=...`                                | Zoho domain ownership  |
| `zmail._domainkey`  | TXT   | Zoho's DKIM key                                        | Zoho DKIM              |
| `resend._domainkey` | TXT   | Resend's DKIM key                                      | Resend DKIM            |
| `send`, `rsend`     | CNAME | `send.forge.rmta.net`, `rsend.forge.rmta.net`          | Resend SPF and bounces |
| `_dmarc`            | TXT   | `v=DMARC1; p=none; rua=mailto:tanner@learnursing.app`  | DMARC, report only     |

Move DMARC to `p=quarantine` once a few weeks of reports show only Zoho and Resend sending.

**One sender since #686 (ADR 0021 §2, owner decision 2026-12-02).** The app sends every email through `src/lib/email`, which calls Resend's HTTP API with `RESEND_API_KEY` and `EMAIL_FROM` (`LeaRN <noreply@learnursing.app>`): reminders (#212), the welcome email (#360), workspace invitations, and now the sign-in link and code, the password reset and the class invite. Supabase Auth sends nothing the app asks for. Locally nothing touches Resend: app mail lands in the local stack's Mailpit at `http://127.0.0.1:55324` (a local production build, as e2e runs, sends app mail there only when `SUPABASE_MAILBOX_URL` is set; `playwright.config.ts` sets it with `E2E_AUTH=1`).

**The sign-in link, the reset and the class invite (#686)** follow the welcome email's pattern (`src/lib/auth/authEmail.ts`): the service role's `auth.admin.generateLink`, which sends nothing, returns a token hash and the one-time code; the app builds `<canonical origin>/auth/confirm?next=...&token_hash=...&type=email` itself (so the redirect allow-list in step 5 is not involved) and sends `templates/magicLink.ts`, `passwordReset.ts` or `classInvite.ts` through `sendLoggedEmail` as kind `sign_in`, `reset` or `class_invite`. The sign-in link and the reset ask for a `recovery` token, which GoTrue refuses for an address with no account and which makes nothing (the old `shouldCreateUser: false`); the class invite asks for a `magiclink` for the account it has just made or found. Both are verified unchanged: the link by `/auth/confirm` (`verifyOtp({ token_hash, type: "email" })`), the code by the code form (`verifyOtp({ email, token, type: "email" })`). The person's answer is the same `sent` whether or not anything went, and the work happens after the answer. These three are sent even when the email log cannot be written (`requireLog: false`): the line `[email] sending without the email log` says so, without the address. An address on the do-not-send list gets nothing, so a person whose address bounced once cannot get a sign-in email until the owner lifts it; they still have their password.

**The GoTrue templates are no longer used by the app.** `supabase/templates/magic_link.html` and `recovery.html` stay in the repository and pasted in both projects for one more release, as the fallback ADR 0021 keeps (Supabase's public endpoints can still send them, and a rollback to an earlier deploy would use them); then they are removed from both dashboards, from `supabase/config.toml` and from step 3. Steps 2–4 matter only for that fallback now.

**The welcome email (#360)** is what a new account gets: "welcome, confirm your address", with what to do first. It is the app's, not a Supabase template, so there is nothing to paste for it. `sendWelcomeEmail` (`src/lib/auth/welcomeEmail.ts`) asks the admin API (`auth.admin.generateLink`, which sends nothing) for a token, builds `<canonical origin>/auth/confirm?next=...&token_hash=...&type=email` itself (so the redirect allow-list in step 5 is not involved), and sends `src/lib/email/templates/welcome.ts` through the app mailer. The invite's email-and-password sign-up sends it after answering, and the student home's "Send the email again" button sends it again; both are counted against the same per-IP and per-address limits as a sign-in link. Supabase's Auth email rate limit (step 4) no longer sees this email, so the app keeps the same ceiling itself: 150 welcome emails an hour for the whole deployment (`src/lib/auth/welcomeLimit.ts`, counted in the shared rate-limit table, no migration), logging `[welcome] the deployment's welcome email ceiling was reached` when it refuses. Raise it there, with step 4, before a class larger than that. A failed send never blocks the sign-up (owner decision 2026-10-06): it logs `[welcome] ... failed` with the error's kind and status, never the address or the token, and the banner still offers to send it again. Preview it at `<preview URL>/gallery/email`.

Until steps 2–4 are done in a project, its magic links go out through Supabase's built-in mailer, which only delivers to the project's own team members and allows about two emails an hour. That is fine for the two of us and useless for a class.

Do these in order, in **both** Supabase projects (production and `vauokqoyvewtzubqajgh`) unless a step says otherwise. Tick each one here in the PR that records it.

> **Status 2026-09-26 (go-live audit):** step 6 is half done: Production has `RESEND_API_KEY` and `EMAIL_FROM`, while Preview has `EMAIL_FROM` only. Steps 1–5 and 7 happen in the dashboards and were not verified. None of this counts for the production project, which does not exist yet.

1. **[x] Resend domain verified.** Resend → Domains → `learnursing.app` shows **Verified** (records in the table above, at Vercel DNS). Nothing else works until this does. Then Resend → API Keys → **Create API key**, permission **Sending access**. A key limited to one domain cannot send from any other, so a key limited to the old domain breaks sending the moment the sender changes. Each key is shown once.
2. **[ ] Supabase custom SMTP.** Supabase → Authentication → Emails → **SMTP Settings** → Enable custom SMTP:
   - Sender email: `noreply@learnursing.app` · Sender name: `LeaRN`
   - Host: `smtp.resend.com` · Port: `465`
   - Username: `resend` · Password: that environment's Resend API key from step 1
     Save. (Source: <https://resend.com/docs/send-with-supabase-smtp>.)
3. **[ ] Magic-link template (fallback only since #686).** Authentication → Emails → **Magic Link**: subject `Sign in to LeaRN`, body = the whole of `supabase/templates/magic_link.html`, pasted as it is. Its link sends a `token_hash` to `/auth/confirm`, so it works on a phone the link was not requested from, and it also shows the one-time code (`{{ .Token }}`, #306), which signs in the device it is typed on. Keep **Email OTP Length** (Authentication → Providers → Email) at 6 to 10 digits; the app accepts that range. The file is generated from `src/lib/email/templates/magicLink.ts` (#268), so it shares the reminders' layout; after a change to it merges, paste it again in both projects. To see it before pasting, open `<preview URL>/gallery/email` (closed on production, like the rest of the gallery), which renders it and both reminders with sample data.
   **Reset password** gets `supabase/templates/recovery.html` the same way, subject `Reset your LeaRN password` (generated from `src/lib/email/templates/passwordReset.ts`). The app never asks Supabase to send it (its own reset email is `renderResetPasswordEmail`, #686), but Supabase's public recover endpoint can, and the default links to supabase.co. Ours resets nothing and links to `{{ .SiteURL }}/sign-in`, so the Site URL (step 5) must be the canonical origin.
4. **[ ] Set the Auth rate limits for a full class (#409).** Authentication → **Rate Limits** (the email limit is only editable once step 2 is saved). The app verifies every link, code and password from its own servers, so Supabase counts a whole deployment's sign-ins against a handful of Vercel addresses, not against each school. Its per-address limits therefore have to admit a computer lab of 100 students behind one public address, the same class the app's own limits admit. Set, in production:

   | Dashboard setting                    | `supabase/config.toml` key | Value                 | Why                                                                                                |
   | ------------------------------------ | -------------------------- | --------------------- | -------------------------------------------------------------------------------------------------- |
   | Rate limit for sending emails        | `email_sent`               | **300 per hour**      | A class of 100 asking for links at once, with retries, plus everyone else that hour. Project-wide. |
   | Rate limit for sign ups and sign ins | `sign_in_sign_ups`         | **150 per 5 minutes** | Password sign-ins, link requests and the sign-in after a sign-up, for 100 students with retries.   |
   | Rate limit for token verifications   | `token_verifications`      | **150 per 5 minutes** | Every emailed link and one-time code is verified from the app's servers.                           |
   | Rate limit for token refreshes       | `token_refresh`            | **150 per 5 minutes** | The default. Leave it; it is already 150.                                                          |

   Preview can keep the defaults (30). Keep Resend's own quota above the email limit: the free plan is 100 emails a day, so upgrade the Resend plan before a class of 100 signs in by email.

   **Since #686 Supabase's email limit no longer sees the app's email**: the sign-in link, reset and class invite do not pass through it, nor does the welcome email. The app's own ceilings are what bound them: per calling address, 150 emailed links and resets together per five minutes (`signInRateLimit.ts`; a valid class invite 120 per class, 150 across classes); per address and caller 3, and per address from every network 12 (the same counters serve the link, the reset and the invite); and the welcome email's 150 an hour for the whole deployment (`welcomeLimit.ts`). There is no deployment-wide count of sign-in emails beyond these: Resend's daily quota is the last ceiling, and a refused send is logged `failed` in the email log. The token verifications limit above still applies, since every link and code is still verified by Supabase.

   The app's own limits sit in front of these, counted in Postgres so they hold across every server instance (#234; row 30 must be applied, or every sign-in and invite link is refused). Per calling address and five minutes: **150** sign-in links (`src/lib/auth/signInRateLimit.ts`), **150** one-time code tries (`signInCodeLimit.ts`), **150** password tries (`passwordLimit.ts`) and **150** sign-ups (`signUpLimit.ts`), raised from 30, 30 and 60 by #409. A request through a **valid** class invite link is counted per class and address instead, at 120, and at most 150 across every class it holds a link to (#217). What stops guessing is unchanged: per address and account together, 3 links, 3 codes, 5 passwords and 5 sign-ups; per account from every network, 12 links, 15 codes, 20 passwords and 10 sign-ups. A refused class invite logs `[invite] a class invite link reached its rate limit` with the class id: if that class is not in the middle of signing up, rotate its link (the class's own page under Classes).

   What these numbers cost, recorded by the #409 security review: Supabase's sign-in endpoint also takes a password straight from any browser with the publishable key, outside the app's limits, and its only per-address limit is the 150 above (it was 30). One address can try 1,800 passwords an hour that way, spread over many accounts, so the minimum password length must stay 8 or more (§7.12 step 4), and turn on **Prevent use of leaked passwords** (Authentication → Providers → Email) if the plan offers it. Supabase fills each per-address budget as a bucket of 30 that refills at the rate set, so a whole class pressing the button in the same minute can still see some students told to wait a few minutes; that message now says so rather than calling the code or password wrong. The lasting fix is Supabase's IP address forwarding (`Sb-Forwarded-For`, on the same page), which needs the server client to use a secret key: a separate story.

5. **[ ] Auth Site URL and redirect URLs.** Authentication → **URL Configuration**. Every emailed link (sign-in and class invites) starts with the app's canonical origin: `SITE_URL` in production (step 6), the deployment's own address on a preview. Supabase must allow exactly that origin.
   - Production project: Site URL = `SITE_URL`; Redirect URLs `<SITE_URL>/**`.
   - Preview project (`vauokqoyvewtzubqajgh`), which serves production too until the §7.3 split: Site URL = the production `SITE_URL` (today `https://learn-nine-alpha.vercel.app`, the project's production domain); Redirect URLs `<SITE_URL>/**`, `https://learn-*-tanner-nielsons-projects.vercel.app/**` (previews) and `http://localhost:3000/**`.
     A redirect that is not on the list is **not refused**: Supabase silently swaps in the bare Site URL, and the template's `{{ .RedirectTo }}&token_hash=...` then becomes a link that goes nowhere. That is how every class invite broke in #304 while sign-in kept working.
     Adding a custom domain changes the canonical origin: update `SITE_URL`, the Site URL and the Redirect URLs together, then redeploy.
6. **[ ] Vercel environment variables.** Vercel → project → Settings → Environment Variables, all server-only (no `NEXT_PUBLIC_`):
   - **Production** scope: `RESEND_API_KEY` = the `learn-production` key; `EMAIL_FROM` = `LeaRN <noreply@learnursing.app>`; `SITE_URL` = the production origin, `https://` and no path (today `https://learn-nine-alpha.vercel.app`).
   - **Preview** scope: `RESEND_API_KEY` = the `learn-preview` key; `EMAIL_FROM` = the same sender. No `SITE_URL`: a preview's links use its own address.
     Redeploy each (env vars apply to a new build only). The reminder job (#212, §7.8) and the welcome email (#360) send app email, and a missing `RESEND_API_KEY` or `EMAIL_FROM` breaks no page; without them the job sends nothing and keeps every reminder for its next run, logging an error that names `RESEND_API_KEY`, and a new student still joins but gets no welcome email (`[welcome] sending the welcome email failed`, kind `config`) until the key is set and they press "Send the email again". Without `SITE_URL`, production falls back to Vercel's production domain, which is right only until a domain is added; `/api/health` counts it as missing (#304).
7. **[ ] Check it.** On the production URL, ask for a link to an instructor address you own: it arrives from `LeaRN <noreply@learnursing.app>` with the LeaRN template, and signs you in. Then open a class's invite link in a private window and ask for a link to a second address you own: its link must start with `<SITE_URL>/auth/confirm?next=`, and it signs you in as a student. Then, on the same invite link in another private window, join with a third address you own and a password: it arrives as "Welcome to LeaRN: confirm your email address", its button's link starts with `<SITE_URL>/auth/confirm?next=%2Flearn`, and opening it removes the "Confirm your email address" banner. Resend → Emails lists them as delivered.
8. **[ ] Resend webhook (#685).** Resend → **Webhooks** → **Add endpoint**: URL `https://www.learnursing.app/api/webhooks/resend`, events `email.sent`, `email.delivered`, `email.delivery_delayed`, `email.bounced`, `email.complained` and `email.failed` (nothing else; any other event is answered 200 and ignored). Open the endpoint and copy its **Signing secret** (`whsec_...`). Vercel → Settings → Environment Variables: `RESEND_WEBHOOK_SECRET` = that secret, server-only, in **Production** and **Preview**. Redeploy (env vars apply to a new build only). Until it is set the route answers `503 webhook_not_configured` (Resend retries, then gives up), logs `[resend-webhook] RESEND_WEBHOOK_SECRET is not set` once per server instance, the log never moves past `sent`, and `/api/health` counts the variable as missing. To check: send yourself a welcome email, then `select status from private.email_log order by created_at desc limit 1;` reads `delivered`, and Resend → Webhooks → the endpoint lists the deliveries as 200. Findamine shares this Resend account, so its events arrive here too; the route finds no row for them and answers 200 without a log line.

The app mailer never logs a recipient's address, a message body or the key, and its errors carry only the HTTP status and Resend's error name. Build each message's idempotency key from what it is about (`reminder:<assignmentId>:<userId>:<kind>`), never from the address; Resend drops a repeat of the same key for 24 hours. The welcome email's key is `welcome:<userId>:<random>`, fresh per send, because a resend is meant to arrive.

**The email log (#684).** Every app send goes through `sendLoggedEmail` (`src/lib/email/send.ts`), which writes a row in `private.email_log` (kind, address, account, who caused it, Resend's id, status) before sending, refuses an address on the do-not-send list (`private.email_suppressions`, filled from Resend's bounces and complaints by #685, or by the owner), and records `sent` or `failed`. The Resend webhook (`POST /api/webhooks/resend`, #685, step 8) then moves the row on by Resend's id: `sent`, `delayed`, `delivered`, `bounced`, `complained` or `failed`, only ever forward, so a repeat or a late event changes nothing. It checks Resend's Svix signature on the raw body first (a signature older than 5 minutes is refused), and puts the recipient on the do-not-send list on a complaint or a permanent (hard) bounce; a transient bounce only marks the row. It logs Resend's id and the event type, never an address. The address is blanked after 180 days (§7.8). On `VERCEL_ENV=production` the mailer refuses an `EMAIL_FROM` outside `@learnursing.app`. To read the latest sends in the SQL editor: `select created_at, kind, status, error_kind from private.email_log order by created_at desc limit 20;`.

### 7.8 Scheduled jobs: reminder emails, the submit at close, and the rate-limit sweep (#212, #248, ADR 0007)

pg_cron in the database calls the app's `POST /api/cron/assignment-reminders` every 15 minutes through pg_net, with a shared secret. Each run submits attempts left open at close (#208) and sends the reminder emails that are due: "Week 5 is open" to every class member when an assignment opens, and "Week 5 closes tomorrow at 17:00" 24 hours before close to members who have not submitted. Until these steps are done in a project nothing is scheduled: no reminder goes out, and the submit at close happens only when someone opens the assignment or its report, as before. Do them after migration 28 is applied and after §7.7 (the job sends through Resend).

Until the §7.3 split there is one project and one job, pointed at the production URL. After the split, repeat steps 1–4 in the production project with its own secret, and leave the preview project unscheduled.

> **Status 2026-09-26 (go-live audit):** steps 3 and 4 are done on `vauokqoyvewtzubqajgh` (both extensions on, both Vault names present, both jobs scheduled and active). Step 2 is not: `CRON_SECRET` is missing from Vercel Production, so every scheduled call gets `503 not_configured` (`net._http_response`). After the split, unschedule both jobs here (`select cron.unschedule('learn-assignment-reminders');` and the same for `learn-rate-limit-sweep`) and do steps 1–5 in the production project.

1. **[ ] Make the secret.** On your own machine: `openssl rand -hex 32` (64 characters; the route refuses anything under 32). It is shown once here and pasted twice below; do not save it anywhere else.
2. **[ ] Vercel `CRON_SECRET`.** Vercel → project → Settings → Environment Variables → `CRON_SECRET` = that value, **Production** scope, server-only (never `NEXT_PUBLIC_`). Redeploy. Until it is set the route answers every call `503 not_configured`.
3. **[ ] Enable the two extensions.** Supabase → Database → Extensions → enable **pg_cron** (it installs into `pg_catalog`) and **pg_net** (schema `extensions`). Or in the SQL editor: `create extension if not exists pg_cron with schema pg_catalog; create extension if not exists pg_net with schema extensions;`
4. **[ ] Store the URL and the secret in Vault, then schedule the job.** Supabase → SQL Editor, in the same project, with the secret from step 1 pasted in place of `<secret>`:

   ```sql
   select vault.create_secret('https://learn-tanner-nielsons-projects.vercel.app/api/cron/assignment-reminders', 'learn_reminders_url');
   select vault.create_secret('<secret>', 'learn_cron_secret');
   select cron.schedule('learn-assignment-reminders', '*/15 * * * *', $$select private.call_reminder_route()$$);
   select private.schedule_rate_limit_sweep();
   select private.schedule_ai_import_sweep();
   select private.schedule_email_log_retention();
   ```

   `select private.schedule_email_log_retention();` schedules `learn-email-log-retention` (#684): daily at 04:41 UTC it blanks the recipient address on email log rows older than 180 days (owner decision 2026-12-02), keeping the row. Pure SQL, no URL and no secret; like the two sweeps it is scheduled by its own migration (`20261207000100_email_log`) where pg_cron is already on, answers `no_pg_cron` otherwise, and is idempotent.
   **The owner digest (#688, ADR 0021 §6).** After row 83 is pushed, in the same SQL editor, store the digest route's URL beside the secret above and make sure the job exists:

   ```sql
   select vault.create_secret('https://www.learnursing.app/api/cron/owner-digest', 'learn_owner_digest_url');
   select private.schedule_owner_digest();
   ```

   The migration schedules `learn-owner-digest` itself where pg_cron is already on, so `select private.schedule_owner_digest();` answers `updated` there and `scheduled` on a project where it was not; it is idempotent either way (`no_pg_cron` means step 3 is not done). Daily at 14:00 UTC it calls `private.call_owner_digest_route()`, which POSTs to that URL with `learn_cron_secret` (https only). The route emails every platform owner one digest (kind `digest` in the email log): new sign-ups, bounces and complaints, free access ending within 14 days, and the day's sends against Resend's 100 a day, with a link to People. On a day with none of the first three it sends nothing. Check: `select private.call_owner_digest_route();` answers `queued` (`not_configured` means the URL or the secret is missing), and a few seconds later `net._http_response` shows `200` with `{"skipped":"nothing_to_report","sent":0}` or `{"owners":1,"sent":1,...}`. Turning it off: `select cron.unschedule('learn-owner-digest');`.
   `select private.schedule_email_log_retention();` schedules `learn-email-log-retention` (#684): daily at 04:41 UTC it blanks the recipient address on email log rows older than 180 days (owner decision 2026-12-02), keeping the row. Pure SQL, no URL and no secret; like the two sweeps it is scheduled by its own migration (`20261207000100_email_log`) where pg_cron is already on, answers `no_pg_cron` otherwise, and is idempotent.

   **Delete your account (#708).** After row 88 is pushed, in the same SQL editor, store the mail route's URL beside the secret above and make sure the job exists:

   ```sql
   select vault.create_secret('https://www.learnursing.app/api/cron/account-deletion', 'learn_account_deletion_url');
   select private.schedule_account_deletion();
   ```

   `learn-account-deletion` runs daily at 05:17 UTC as `select private.run_account_deletions()`, in SQL: it deletes every account past its 14 days (`private.delete_account`, each in its own block; a refusal or an error leaves the account waiting and is met again the next day), queues the reminder for accounts 2 days or less from their day, drops queued mail older than 7 days, and then, only when something is queued, calls `private.call_account_deletion_route()`, which POSTs to that URL with `learn_cron_secret` (https only). The route sends the reminders and the "your account has been deleted" notices (kinds `account_deletion_reminder` and `account_deleted`). Without the URL the deletions still happen and the mail waits up to 7 days for it. The migration schedules the job itself where pg_cron is on, so the call answers `updated` there, `scheduled` elsewhere, `no_pg_cron` before step 3; it is idempotent. Check: `select private.run_account_deletions();` answers `{"outcomes": {}, "reminders": 0, "mail": "none_queued"}` on a quiet day; `outcomes` counts `deleted`, `not_due`, `has_subscription`, `platform_owner`, `needs_close` or `error_<SQLSTATE>`. An `error_42501` means the function's owner may not delete from `auth.users` here (not verified on hosted, as for the sweep in §7.13). Turning it off: `select cron.unschedule('learn-account-deletion');` — accounts then stay locked past their day until it is back.

   `select private.schedule_ai_import_sweep();` schedules `learn-ai-import-sweep` (#348): daily at 03:23 UTC it deletes AI import batches still open and untouched for 7 days. Like the rate-limit sweep it needs only pg_cron, is scheduled by its own migration where pg_cron is already on, and is idempotent.

   The last line schedules the second job, `learn-rate-limit-sweep` (#248): every 5 minutes it deletes up to 5000 expired rows from `private.shared_rate_limits`, the sign-in, invite and cron limiter of #234, so a flood from many addresses cannot grow that table faster than the limiter's own cleanup. It needs no URL and no secret, only pg_cron. It answers `scheduled`, or `updated` when its migration (`20260925050000_rate_limit_sweep`) already scheduled it (the migration does that on a project where pg_cron was on before it was applied), or `no_pg_cron` when step 3 is not done. Running it again never makes a second job: it resets the existing one and switches it back on.

   Use the production URL (or the custom domain once it exists); a preview URL sits behind Vercel's deployment protection and would answer with a login page. To change either value later: `select vault.update_secret((select id from vault.secrets where name = 'learn_cron_secret'), '<new secret>');` (and the same for the URL), then update `CRON_SECRET` in Vercel and redeploy. Never run `create_secret` again for a name that already exists: Vault allows two secrets with one name, and although the job reads the newest, a stale copy is confusing to debug. Check with `select name, created_at from vault.secrets where name like 'learn_%';`

5. **[ ] Check it.** In the SQL editor, `select private.call_reminder_route();` must answer `queued` (anything else names what is missing: `no_pg_net`, `no_vault` or `not_configured`). A few seconds later, `select status_code, content from net._http_response order by created desc limit 1;` shows `200` and a body of counts only, such as `{"autoSubmitted":0,"opened":0,"closingSoon":0,"sent":0,...}`. A `401` means the two secrets differ; `503` means `CRON_SECRET` is missing from the deployment. After 15 minutes, `select status, return_message from cron.job_run_details order by start_time desc limit 3;` shows the scheduled runs succeeding. `select jobname, schedule, active from cron.job;` lists exactly two jobs, `learn-assignment-reminders` and `learn-rate-limit-sweep`, both active.

**Turning the sweep off:** `select cron.unschedule('learn-rate-limit-sweep');`. The limiter still removes up to 20 expired rows on every call, as before #248; `select count(*) from private.shared_rate_limits;` shows how far the table has grown. `select private.schedule_rate_limit_sweep();` brings it back.

**Turning the reminders off:** `select cron.unschedule('learn-assignment-reminders');`. Nothing is lost: what is owed stays owed, and whatever is still due when the job comes back goes out then (an "is open" email only within a day of opening, so a long pause does not send stale ones).

**A class's time zone.** The due time in each email, on the student home and on the assignment pages is in the class's time zone, which is `America/Denver` for a new class. An instructor changes it in the app: Classes → the class → **Time zone** (#242). The database refuses a name Postgres does not know, whoever writes it.

**What was sent.** `select o.kind, o.status, o.tries, o.last_error, o.sent_at from private.email_outbox o order by o.created_at desc limit 20;` lists recent reminders with their state. The table holds no addresses and the route logs none; `last_error` is only an error kind such as `rate_limited`. A reminder is given up after five failed tries (`status = 'failed'`).

**Access reminders (#665, ADR 0020).** A third job, `learn-access-reminders`, calls `POST /api/cron/access-reminders` once a day at **15:05 UTC (08:05 MST, 09:05 MDT)** through pg_net with the same `learn_cron_secret`. Each run asks `public.due_access_reminders()` what is owed, sends each email through Resend from `EMAIL_FROM` and records it with `public.record_access_reminder()` only once Resend accepted it; one failed send is logged by grant id and error kind and tried again the next day, and never stops the others. What is owed, in Mountain calendar days to the grant's last day: a semester pass or a Program trial, 7 days and 1 day before, to the person who started the workspace ("subscribe on the billing page"; replies go to support@learnursing.app); a Program contract, 30 days before to them ("reply to renew") and 60 and 30 days before to **support@learnursing.app** ("Program for <workspace> ends <date>: send the renewal invoice", with the founder's address and the contract reference). Nothing about enforcement changes: after the end date the workspace is in the existing lapsed state, which matters only once enforcement is on. Needs row 79 applied, §7.7 (Resend) and steps 1–3 above.

1. **[ ] Push row 79** (`20261205000100_access_reminders`). Where pg_cron is already on, the migration schedules the job itself (`select private.schedule_access_reminders();` does the same later, and answers `scheduled`, `updated` or `no_pg_cron`; running it again never makes a second job). Until step 2 each run answers `not_configured` and sends nothing.
2. **[ ] Store the route's URL in Vault**, in the production project only (`learn_cron_secret` is already there; do not create it again):

   ```sql
   select vault.create_secret('https://www.learnursing.app/api/cron/access-reminders', 'learn_access_reminders_url');
   select private.schedule_access_reminders();
   ```

   The URL must be `https://`, on the same host as `learn_reminders_url`. Never on staging: keep `learn_access_reminders_url` out of the `learn` project's Vault, so staging never emails a school.

3. **[ ] Check it.** `select private.call_access_reminders_route();` answers `queued` (otherwise `no_pg_net`, `no_vault` or `not_configured`, as in step 5). A few seconds later `select status_code, content from net._http_response order by created desc limit 1;` shows `200` and counts only: `{"due":0,"sent":0,"failed":0,"skipped":0,"unrecorded":0,"deferred":0}`. `401`: the secrets differ; `503`: `CRON_SECRET` is missing; `429`: more than 6 runs in an hour. `select jobname, schedule, active from cron.job where jobname = 'learn-access-reminders';` shows `5 15 * * *`, active.

**What went out:** `select s.reminder, s.ends_at, s.sent_at, g.kind, g.org_id from private.access_reminders_sent s join public.access_grants g on g.id = s.grant_id order by s.sent_at desc limit 20;`. A reminder goes once per grant and end; extending a contract (`pnpm program extend`) makes its reminders due again for the new end. **Turning them off:** `select cron.unschedule('learn-access-reminders');`; what is owed stays owed and goes out when the job comes back, if it is still in its window.

### 7.9 Error reporting through Sentry (#235)

> **Optional (owner decision, 2026-10-13).** Go-live does not wait for Sentry: `/api/health` and `pnpm golive:check` no longer ask for the DSNs. Everything below still works whenever the variables are added.

The app reports browser and server errors to Sentry on the free tier. It is off until the DSN is set: without it nothing loads, nothing is sent, and the build is the same as before. Every event is scrubbed in the app before it leaves (`src/lib/observability/scrub.ts`): no user, no cookies, no request body or query string, and emails, names, invite tokens (`/c/…`), join codes, session ids in `/live/…` and `/play/…`, answer keys and rationales are removed or masked. There is no session replay and no tracing: at a 10% server sample, about one page load in five waited ~20 s for its first byte (2026-11-19), so tracing stays off until that is understood.

1. **[ ] Create the Sentry project.** sentry.io → sign up on the free (Developer) plan → Create Project → platform **Next.js**, alert frequency "Alert me on every new issue", name `learn-web`. Skip the wizard's install step; the code is already in the repo.
2. **[ ] Harden the project's own privacy settings** (a second layer behind the in-app scrub). Project → Settings → Security & Privacy: turn on **Data Scrubber**, **Use Default Scrubbers** and **Prevent Storing of IP Addresses**. Organization → Settings → Security & Privacy: the same two scrubber switches.
3. **[ ] Copy the DSN.** Project → Settings → Client Keys (DSN). It looks like `https://<key>@o<n>.ingest.us.sentry.io/<id>`. A DSN can only send events, so it is safe in the browser.
4. **[ ] Make an upload token.** Organization → Settings → Developer Settings → Organization Tokens → Create. It is shown once. It uploads source maps at build so stack traces are readable; the build deletes the maps from the output afterwards, so they are never served. Note the organization slug and the project slug from the Sentry URL (`sentry.io/organizations/<org>/projects/<project>/`).
5. **[ ] Add five variables to Vercel**, each in **Production** and **Preview**: Vercel → project → Settings → Environment Variables.

   | Variable                 | Value                 | Notes                                                   |
   | ------------------------ | --------------------- | ------------------------------------------------------- |
   | `SENTRY_DSN`             | the DSN from step 3   | server errors                                           |
   | `NEXT_PUBLIC_SENTRY_DSN` | the same DSN          | browser errors; baked in at build                       |
   | `SENTRY_AUTH_TOKEN`      | the token from step 4 | build only; mark it **Sensitive**; never `NEXT_PUBLIC_` |
   | `SENTRY_ORG`             | the organization slug | build only                                              |
   | `SENTRY_PROJECT`         | `learn-web`           | build only                                              |

   Then redeploy (variables apply to a new build only). Without the last three, errors are still reported and the build skips the source map upload with a warning. Production and previews file under separate environments (`production`, `preview`) in the one project, from Vercel's `VERCEL_ENV`; keep Vercel's "Automatically expose System Environment Variables" on so the browser gets `NEXT_PUBLIC_VERCEL_ENV`.

6. **[ ] Check it on a preview.** Open `<preview URL>/gallery/sentry-check` (it is closed on production, like the rest of the gallery). Press **Throw in the browser**, then open **Throw on the server**. Within a minute both errors appear in Sentry → Issues, filtered to the `preview` environment. Open each one: the message must read `fake student [email] opened /c/[redacted] with code [code]`, and the event must have no User, no Cookies and no request body. If the fake email, token or code appears in full, stop and report it; the scrub did not run.
7. **[ ] Set the alert rules.** Project → Alerts → Create Alert → Issues: "A new issue is created" → email the owner, environment `production`. Add a second: "The issue is seen more than 10 times in 1 hour" → email. The free tier allows 5,000 errors a month; Settings → Spike Protection stays on so one bad deploy cannot use them up.
8. **[ ] Alert on a sign-in ceiling (#159).** When a per-address sign-in ceiling refuses (links, passwords or one-time codes), the server sends one warning, `A sign-in ceiling refused a request`, tagged `auth.ceiling` = `link`, `password` or `code`. It carries no address, IP or user. It is sent at most once per path per five minutes per server instance, so it cannot use up the quota, and each refusal is also logged as before. A refusal like this means one address is being asked for from several networks at once, which is what a lockout of that person looks like. Project → Alerts → Create Alert → Issues. **When:** "The issue is seen more than 0 times in 1 minute" (that is, any event). **If:** "The event's tags match" `auth.ceiling` **is set**. **Then:** email the owner. Environment `production`, action interval 5 minutes, name `Sign-in ceiling`. To check it, open the issue it files (Issues, search `auth.ceiling:link`) after a test and confirm the event has no User and no address anywhere. When it fires, look in Vercel's logs for `reached the deployment-wide ceiling` or `-try ceiling`; the decision on what to do about a sustained lockout is still #159.

**What it costs the browser** (measured for #272 on 2026-09-25, Next 16.3.4 with Turbopack). A preview has no DSN until step 5, so this was measured with two local production builds of the same commit: one with no Sentry variables, one with `NEXT_PUBLIC_SENTRY_DSN` and `SENTRY_DSN` set to a dummy DSN (`https://<32 hex>@o0.ingest.us.sentry.io/0`) and no upload credentials. Next 16 no longer prints a First Load JS column, so first-load JS is counted from the build: `rootMainFiles` in `.next/build-manifest.json` plus every chunk in the route's `entryJSFiles` (layouts, page, error and not-found boundaries) in `.next/server/app/<route>/page_client-reference-manifest.js`, deduplicated, each gzipped at level 9.

| Route               | First-load JS, no DSN (gzip) | With a DSN (gzip) | Delta            |
| ------------------- | ---------------------------- | ----------------- | ---------------- |
| `/`                 | 157,823 B                    | 157,983 B         | +160 B (+78 raw) |
| `/learn`            | 152,861 B                    | 153,035 B         | +174 B (+78 raw) |
| `/play/[sessionId]` | 239,947 B                    | 240,124 B         | +177 B (+78 raw) |

First load barely moves, because `instrumentation-client.ts` only starts a dynamic import; the delta is the DSN string and the build-time flags. The SDK itself is one lazy chunk, fetched after hydration and only when a DSN is set: **50,798 B gzip (150,697 B raw)** with the DSN build. The no-DSN build still emits that chunk (72,521 B gzip, larger because the Sentry build plugin's tree-shaking flags are not applied), but no page requests it.

**Turning it off:** delete `SENTRY_DSN` and `NEXT_PUBLIC_SENTRY_DSN` from the scope and redeploy.

### 7.10 Nightly encrypted backup, and restoring it (#236)

`.github/workflows/db-backup.yml` dumps the production database every night at 09:17 UTC (and whenever it is run by hand), encrypts it with [age](https://age-encryption.org) to the owner's public key, and keeps it as a workflow artifact for 14 days. It runs `scripts/db-backup.sh`. It is the fallback whichever plan production is on (owner decision 2026-09-24): Pro keeps its own 7 daily backups, but they cannot be downloaded or restored anywhere else.

**This repo is public, so anyone with a GitHub account can download these artifacts.** That is why encryption is not optional. The workflow holds only the public key, so it can encrypt but never decrypt. Every dump goes straight from `pg_dump` into `age` through a pipe, so no plaintext file is ever written, logged, cached or uploaded. The workflow runs only on its schedule or by hand, never for a pull request, and has read-only permissions.

**What a backup holds.** Five files, each an age ciphertext:

| File               | What it is                                                                                                                                                                                                                                                                                                       |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `roles.sql.age`    | custom database roles (`supabase db dump --role-only`); today there are none, only settings on the platform's roles                                                                                                                                                                                              |
| `schema.sql.age`   | the full definition of `public`, `private` and `live`: tables, functions, RLS policies, grants, and the extensions in use (`supabase db dump`)                                                                                                                                                                   |
| `data.sql.age`     | every row of `public`, `private` and `live`, **and of `auth`: `auth.users`, identities and sessions** (`supabase db dump --data-only`). Without `auth.users` a restored class has rosters, attempts and scores that belong to nobody, and no student can sign in, so a backup without it is useless for a cohort |
| `history.sql.age`  | the rows of `supabase_migrations`, so `supabase db push` knows which migrations the restored project already has; its tables are made only if missing and emptied first (`scripts/db-backup-history.sql`), so it loads whether or not the new project has them                                                   |
| `platform.sql.age` | our triggers on `auth.users` (a new account gets a profile, an invite is accepted) and our policies on `realtime.messages` (the private live channel). `supabase db dump` leaves those schemas out; `scripts/db-backup-platform.sql` says why they matter                                                        |

**What it does not hold:** the Vault secrets and the pg_cron job from §7.8 (Vault is encrypted with the old project's own key, and a restored copy should not start calling production by itself), Storage files (the app stores none), and project settings that live outside the database: auth settings and email templates, the JWT signing key, Realtime's "Allow public access" switch. A restore therefore ends with those steps done by hand, listed in step 5.

1. **[ ] Make the key pair, once, on your own machine.** Install age (`winget install FiloSottile.age`, `brew install age` or `sudo apt install age`), then:

   ```sh
   age-keygen -o learn-backup-key.txt
   # Public key: age1...   <- this line is the recipient; it is safe to share
   ```

   The file holds the **private** key (`AGE-SECRET-KEY-1...`). Put it in your password manager as a secure note, keep one offline copy (a USB stick or a printout in a drawer), and delete the file. Never put it in the repo, in a GitHub secret, in Vercel or in a chat. Lose it and every backup is unreadable; leak it and anyone can read the last 14 days of backups, so make a new pair, replace the secret in step 2 and delete the old artifacts (`gh run list -w db-backup.yml`, then `gh run delete <id>` for each).

2. **[ ] Set the two secrets** (`gh secret set`, which reads the value from the prompt and keeps it out of shell history). `BACKUP_AGE_RECIPIENT` is a repository secret; `PROD_DB_URL` is a secret of the `backup` and `release` environments, never of the repository (§7.17): `gh secret set PROD_DB_URL --env backup` and `gh secret set PROD_DB_URL --env release`.
   - `BACKUP_AGE_RECIPIENT` = the `age1...` public key. The script refuses a value that is not a public key, and refuses outright a value that is a secret key.
   - `PROD_DB_URL` = the production project's **session pooler** string: Supabase → the production project → Connect → Session pooler. It looks like `postgresql://postgres.<prod-ref>:<password>@aws-0-us-east-1.pooler.supabase.com:5432/postgres`, with the database password from §7.3 step 1 (percent-encode any `@ : / ? #` in it). The session pooler because GitHub's runners have IPv4 only and the direct connection is IPv6 only; not the transaction pooler (port 6543), which `pg_dump` cannot use.

   Until both are set the workflow does nothing and stays green, with a notice saying so. Leave `PROD_DB_URL` unset until the §7.3 production project exists; pointing it at the preview project for a drill is fine.

3. **[ ] Run it by hand once.** `gh workflow run db-backup.yml`, then `gh run watch`. The run's summary lists an artifact named `db-backup-<UTC time>` with the five `.age` files. If a step fails, nothing is uploaded: a failed dump never leaves a partial backup behind.

4. **Download and decrypt.** In a folder outside the repo, because the plaintext holds every student's email address and answers:

   ```sh
   gh run list -w db-backup.yml --limit 5                      # pick a run id
   gh run view <run-id>                                        # names its artifact, db-backup-<UTC time>
   gh run download <run-id> -n db-backup-<UTC time> -D backup  # backup/*.sql.age
   umask 077                                                   # decrypted files readable by you alone
   mkdir -p plain
   for part in roles schema data history platform; do
     age --decrypt --identity /path/to/learn-backup-key.txt \
       --output "plain/$part.sql" "backup/$part.sql.age"
   done
   ```

   Delete `plain/` as soon as the restore is done.

5. **Restore into a fresh project, step by step.**
   1. Create the project as in §7.3 steps 1–2. **Do not** run `db push` or load `seed.sql`: the backup brings the schema, the data and the migration history itself.
   2. Copy its session pooler string (as in step 2 above) into `NEW_DB_URL` without echoing it, for example `read -rs NEW_DB_URL`.
   3. From the repo root, with a `psql` of version 17 or later, in one transaction so a failure leaves the project empty rather than half restored:

      ```sh
      psql --single-transaction --variable ON_ERROR_STOP=1 \
        --file plain/roles.sql \
        --file scripts/db-restore-prepare.sql \
        --file plain/schema.sql \
        --command 'SET session_replication_role = replica' \
        --file plain/data.sql \
        --file plain/history.sql \
        --file plain/platform.sql \
        --dbname "$NEW_DB_URL"
      ```

      `scripts/db-restore-prepare.sql` must come before `schema.sql`. A fresh project grants ALL on every new table and function in `public` to `anon` and `authenticated` by default, and `pg_dump` does not undo that; without the prepare step the restored tables come back open to `anon` (TRUNCATE included, which RLS does not stop) and every function closed to `anon` in #233 is open again. `session_replication_role = replica` keeps triggers from firing while rows load, so loading `auth.users` does not make a second profile for every user. The command is Supabase's own restore order from its CLI backup guide; `data.sql` sets the same thing itself and ends with `RESET ALL`, which is fine because what follows it loads no rows through a trigger. If `history.sql` is the only file that fails (a newer CLI can change the history table), leave it out, re-run the rest, and record the history with `supabase migration repair --status applied <version>` for each row in §7.2.

   4. Check it: `pnpm exec supabase link --project-ref <new-ref>` then `pnpm exec supabase migration list`, where every row in §7.2 shows on both sides. Sign in as an instructor and open a class.
   5. Finish what the database does not carry: §7.3 step 6 (Vercel's variables, including the new project's `SUPABASE_JWT_SIGNING_KEY`) and step 8 (Realtime public access off); §7.3 step 5's auth settings, if they were changed from the defaults; §7.8 steps 3–4, only if this project is becoming production (`schema.sql` already creates pg_cron and pg_net, so step 3 changes nothing and is safe to repeat; step 4's Vault secrets and job are not in the backup). Everyone signs in again, because the new project signs tokens with a new key; accounts and passwords come through intact.

**Tested end to end on 2026-09-24** against the local stack, twice. Each time the source was the migrated, seeded database with pg_cron, pg_net, a Vault secret and a scheduled job; it was dumped by `scripts/db-backup.sh`, decrypted, and restored as in step 5 into the stack reset with no migrations and no seed, which is what a fresh project is. Both times the row counts matched in all 62 tables of `public`, `private`, `live`, `auth`, `storage`, `cron` and `supabase_migrations`, with the one expected difference that `cron.job` was empty, and a `pg_dump --schema-only` of the whole restored database, every schema included, matched the source line for line. The first run added a fictional cohort (three students with auth accounts, a class, an assignment, three scored attempts): the restored students and demo account were all there, the demo account signed in through Auth, and `migration list` showed all 30 migrations on both sides. The second run used the seed alone, because the pgTAP suite assumes it, and the full suite (`pnpm test:db`, 32 files, 923 tests) passed against the restored database. Without `db-restore-prepare.sql`, the schema comparison showed 99 grants wider than the source; with it, none. A third run restored into an empty project that already had `supabase_migrations` with a stale row in it, and ended with exactly the source's history.

**Not yet tested against a hosted project.** On a hosted project `postgres` is not a superuser, which the local stack cannot reproduce, so the first real drill is the demo step: restore a nightly backup into a scratch project (a free one, deleted afterwards), and write the result here. Check there, after the restore, that `select count(*) from information_schema.role_table_grants where grantee = 'anon' and table_schema = 'public' and privilege_type = 'TRUNCATE';` is `0`: the prepare step did its job.

To repeat the drill locally: dump the running stack with `PROD_DB_URL=postgresql://postgres:postgres@127.0.0.1:55322/postgres`, `BACKUP_AGE_RECIPIENT` and `OUT_DIR` set; reset the stack to an empty project with `supabase --workdir <copy> db reset`, where the copy is `supabase/config.toml` and `supabase/templates` with `[db.migrations]` and `[db.seed]` set to `enabled = false`; restore as in step 5; then `pnpm test:db`. Finish with a plain `pnpm exec supabase db reset` to put the stack back.

**Free-tier pausing.** A free project pauses after about a week without activity. The nightly dump connects to the database every day, which should count as activity and keep production awake. Do not rely on it alone: Supabase decides what counts, it could change, and a backup that stops (a secret expired, a failed run nobody opened) stops keeping the project awake at the same moment. GitHub also turns off scheduled workflows in a repo with no commits for 60 days. Check the Actions tab weekly, or subscribe to failed runs (GitHub → your profile → Settings → Notifications → Actions → "Send notifications for failed workflows only"), and decide the plan at go-live as planned.

### 7.11 Go-live: every owner step in order, and `pnpm golive:check` (#237)

Before the first real student gets an invite, do these in order, then run the check until every automated line passes. Each step is written out in full in the section it names; this is the order, not the detail.

1. **[ ] Production project** (§7.3 steps 1–4): create `learn-prod`, copy its ref, `db push` every migration in §7.2, load `seed.sql`. Check the replay locally first if §7.2 changed since the last one (§7.5). §7.4 is only for catching up a project that already exists.
2. **[ ] Instructor accounts in the shared workspace** (§7.3 step 5 and §7.6): **Add a person** on `/owner/people` for each colleague who shares it, once row 82 is pushed and the owner is in `private.platform_owners`; until then, Add user, then `select private.make_instructor('<address>');`. Everyone else signs up for themselves (§7.12). **Leave the demo account out of production**: do not set `DEMO_ACCOUNT_EMAIL` or `DEMO_ACCOUNT_PASSWORD` in Vercel Production (delete them if they are there), so "Use the demo account" is not on the sign-in page students see. The check fails while either is set.
3. **[ ] Vercel Production variables** (§7.3 step 6): the Supabase URL, publishable key, `SUPABASE_SECRET_KEY` and `SUPABASE_JWT_SIGNING_KEY`, all from the production project. Redeploy and check the ref (§7.3 step 7).
4. **[ ] Realtime private-only** (§7.3 step 8): "Allow public access" off. Never add `live` or `private` to the Data API's exposed schemas. Then push migration 49 (#178), which drops the last open policy on `live.session_public_state`. Do it in that order: with public access still on, a phone already in a room on a public channel would stop hearing the room.
5. **[ ] Email** (§7.7 steps 1–8): Resend domain and key, custom SMTP, the magic-link template, the Auth rate limits, the Auth URL configuration, `RESEND_API_KEY` and `EMAIL_FROM` in Vercel, a real link to your own inbox, and the Resend webhook with `RESEND_WEBHOOK_SECRET`.
6. **[ ] Scheduled jobs** (§7.8 steps 1–5): `CRON_SECRET` in Vercel, pg_cron and pg_net, the two Vault secrets, `cron.schedule` and `private.schedule_rate_limit_sweep()`, then `private.call_reminder_route()` answers `queued`.
7. **[ ] Sentry, optional** (§7.9 steps 1–8; the check does not ask for it): the project, its privacy settings, the five variables, a test error from a preview, the alert rules (step 8 is the sign-in ceiling alert, #159).
8. **[ ] Backups** (§7.10 steps 1–3): the age key pair, `BACKUP_AGE_RECIPIENT` and `PROD_DB_URL`, one run by hand. Do a restore drill into a scratch project before students depend on it.
9. **[ ] Choose the plan** (owner decision, 2026-09-24): Pro, or free plus the nightly dump.
10. **[ ] Open sign-up** (§7.12 steps 1–4): the Turnstile widget and its two variables in Vercel, "Allow new users to sign up" and "Allow anonymous sign-ins" off, and a minimum password length of 8.
11. **[ ] Run the check** (below) against production. Every automated line passes; work through each MANUAL line by hand.

**Running it.** From the repo root, on a machine signed in to the Supabase CLI (`pnpm exec supabase login`; the queries go through it) and, for the backup line, to GitHub (`gh auth login`):

```sh
read -rs GOLIVE_HEALTH_TOKEN && export GOLIVE_HEALTH_TOKEN   # paste production's CRON_SECRET; not echoed
pnpm golive:check -- --url https://learn-tanner-nielsons-projects.vercel.app \
  --project-ref <prod-ref> --publishable-key <the sb_publishable_ key>
```

On PowerShell, `$env:GOLIVE_HEALTH_TOKEN = Read-Host -MaskInput` does the same. To check the hosted Auth URLs, template, public sign-up, password length and anonymous sign-ins too, set `SUPABASE_ACCESS_TOKEN` the same way to a personal access token (supabase.com/dashboard/account/tokens); it is read from the environment only, sent only to `api.supabase.com`, and never printed. To check the Stripe catalog and the webhook endpoint too, set `STRIPE_SECRET_KEY` the same way, against production to a live key that can read **Prices** and **Webhook Endpoints** (a restricted key made for the run, read access to those two only; delete it afterwards). `pnpm golive:check` never loads `.env.local`, so a key there is not used; the key is sent only to Stripe, only lists, and is never printed. A test key against production, or a live key against anything else, is refused before Stripe is called. `GOLIVE_HEALTH_TOKEN` is optional: without it the check reads the public health answer, which says only whether the site is ready, not which variable is missing, and the Turnstile keys line is MANUAL. The publishable key is public (it ships to every browser) and is only used to ask PostgREST which schemas it exposes; without it that line is MANUAL. To try it against the local stack: `pnpm golive:check -- --url http://127.0.0.1:3000 --local` with `pnpm dev` running. There it reports the expected failures: no Resend, the demo account on, no pg_cron (so neither scheduled job), #178 not applied, and no backup.

It prints one line per check, `PASS`, `FAIL` or `MANUAL`, each with what it found and the step above that fixes it, and exits non-zero when any line fails. It is read-only: single `select` statements through `supabase db query`, GETs to the site and to PostgREST, `gh run list`, and, with `STRIPE_SECRET_KEY`, two Stripe lists. It never prints a key, a password or the token. What it checks:

| Line                        | How                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Fixed by                       |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| migrations                  | `supabase_migrations.schema_migrations` equals the files in `supabase/migrations`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | §7.3 step 3, §7.4              |
| exposed schemas             | PostgREST's refusal of an unknown schema lists the exposed ones; only `public` and `graphql_public` pass (docs/audits/S10-security.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                   | §7.3 step 8                    |
| `live.session_public_state` | anon has no select, or no `using (true)` policy applies to anon (#178)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | §7.3 step 8, #178              |
| site                        | `/api/health` answers, reaches Supabase, and names the `--project-ref` project                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | §7.3 steps 6–7                 |
| variables                   | `/api/health` reports every variable in `src/lib/golive/envVars.ts` as set: the four Supabase ones, `RESEND_API_KEY`, `EMAIL_FROM`, `SITE_URL` (production only) and `CRON_SECRET`. The Sentry DSNs are optional and not asked for                                                                                                                                                                                                                                                                                                                                                       | the step it names              |
| demo account                | neither `DEMO_ACCOUNT_*` variable is set                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | step 2 above                   |
| Turnstile keys              | with `GOLIVE_HEALTH_TOKEN`: `/api/health` reports `signUpCaptcha`. Fails when production has neither variable, or any deployment has only one: both refuse every sign-up (#359). It does not prove Cloudflare accepts the keys. Without the token, MANUAL                                                                                                                                                                                                                                                                                                                                | §7.12 steps 1–2                |
| Stripe                      | with `GOLIVE_HEALTH_TOKEN`: `/api/health` reports `stripe` (#518). PASS for live keys; MANUAL for none or sandbox keys, since billing ships switched off and live keys wait for the production split; FAIL for a half-set pair, a wrong-shaped value or a live key outside production, naming the unset variable. Never counts towards `ready`. Without the token, MANUAL                                                                                                                                                                                                                | §7.15 steps 6–7                |
| Stripe catalog              | with `STRIPE_SECRET_KEY` in the shell running the check (never `.env.local`): two read-only lists, prices by lookup key and webhook endpoints (#669). PASS when every key of `PRICE_LOOKUP_KEYS` and the three Program keys exists, is active and has the terms in `scripts/stripe-catalog-lib.mjs`, and an enabled endpoint at `<site>/api/stripe/webhook` receives every event the webhook handles. FAIL names each missing, archived or mismatched key and each missing event, and refuses a test key against production or a live key against anything else. Without the key, MANUAL | §7.15 steps 5–6, §7.15a step A |
| reminder job                | pg_cron is on, `learn-assignment-reminders` is scheduled and active, and both Vault names exist                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | §7.8 steps 3–4                 |
| rate-limit sweep            | pg_cron is on and exactly one `learn-rate-limit-sweep` job is scheduled and active (#248)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | §7.8 steps 3–4                 |
| backup                      | the newest successful `db-backup.yml` run is under 26 hours old and uploaded a `db-backup-*` artifact (MANUAL when `gh` cannot answer)                                                                                                                                                                                                                                                                                                                                                                                                                                                   | §7.10 steps 2–3                |
| auth URLs and template      | with `SUPABASE_ACCESS_TOKEN`: the Management API's Auth config. The Site URL is the site, a Redirect URL admits `<site>/auth/confirm?next=...` (#304), and the magic-link template has the token-hash link, the code and a 6–10 digit length (#306). Without the token, MANUAL                                                                                                                                                                                                                                                                                                           | §7.7 steps 3, 5                |
| public sign-up              | with `SUPABASE_ACCESS_TOKEN`: the Auth config's `disable_signup` is true, so accounts come only from the app's server, behind its CAPTCHA and limits (#359). Without the token, MANUAL                                                                                                                                                                                                                                                                                                                                                                                                   | §7.12 step 3                   |
| password length             | with `SUPABASE_ACCESS_TOKEN`: the Auth config's `password_min_length` is 8 or more (#359). Without the token, MANUAL                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | §7.12 step 4                   |
| anonymous sign-ins          | with `SUPABASE_ACCESS_TOKEN`: the Auth config's `external_anonymous_users_enabled` is false, so nobody gets a signed-in session without an account (#359). Without the token, MANUAL                                                                                                                                                                                                                                                                                                                                                                                                     | §7.12 step 3                   |
| manual                      | Realtime public access, and SMTP and the rate limits                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | the step it names              |
| Line                        | How                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Fixed by                       |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------                                                                                                                                                                                                                | -----------------              |
| migrations                  | `supabase_migrations.schema_migrations` equals the files in `supabase/migrations`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | §7.3 step 3, §7.4              |
| exposed schemas             | PostgREST's refusal of an unknown schema lists the exposed ones; only `public` and `graphql_public` pass (docs/audits/S10-security.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                   | §7.3 step 8                    |
| `live.session_public_state` | anon has no select, or no `using (true)` policy applies to anon (#178)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | §7.3 step 8, #178              |
| site                        | `/api/health` answers, reaches Supabase, and names the `--project-ref` project                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | §7.3 steps 6–7                 |
| variables                   | `/api/health` reports every variable in `src/lib/golive/envVars.ts` as set: the four Supabase ones, `RESEND_API_KEY`, `EMAIL_FROM`, `SITE_URL` (production only), `RESEND_WEBHOOK_SECRET` and `CRON_SECRET`. The Sentry DSNs are optional and not asked for                                                                                                                                                                                                                                                                                                                              | the step it names              |
| demo account                | neither `DEMO_ACCOUNT_*` variable is set                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | step 2 above                   |
| Turnstile keys              | with `GOLIVE_HEALTH_TOKEN`: `/api/health` reports `signUpCaptcha`. Fails when production has neither variable, or any deployment has only one: both refuse every sign-up (#359). It does not prove Cloudflare accepts the keys. Without the token, MANUAL                                                                                                                                                                                                                                                                                                                                | §7.12 steps 1–2                |
| Stripe                      | with `GOLIVE_HEALTH_TOKEN`: `/api/health` reports `stripe` (#518). PASS for live keys; MANUAL for none or sandbox keys, since billing ships switched off and live keys wait for the production split; FAIL for a half-set pair, a wrong-shaped value or a live key outside production, naming the unset variable. Never counts towards `ready`. Without the token, MANUAL                                                                                                                                                                                                                | §7.15 steps 6–7                |
| reminder job                | pg_cron is on, `learn-assignment-reminders` is scheduled and active, and both Vault names exist                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | §7.8 steps 3–4                 |
| rate-limit sweep            | pg_cron is on and exactly one `learn-rate-limit-sweep` job is scheduled and active (#248)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | §7.8 steps 3–4                 |
| backup                      | the newest successful `db-backup.yml` run is under 26 hours old and uploaded a `db-backup-*` artifact (MANUAL when `gh` cannot answer)                                                                                                                                                                                                                                                                                                                                                                                                                                                   | §7.10 steps 2–3                |
| auth URLs and template      | with `SUPABASE_ACCESS_TOKEN`: the Management API's Auth config. The Site URL is the site, a Redirect URL admits `<site>/auth/confirm?next=...` (#304), and the magic-link template has the token-hash link, the code and a 6–10 digit length (#306). Without the token, MANUAL                                                                                                                                                                                                                                                                                                           | §7.7 steps 3, 5                |
| public sign-up              | with `SUPABASE_ACCESS_TOKEN`: the Auth config's `disable_signup` is true, so accounts come only from the app's server, behind its CAPTCHA and limits (#359). Without the token, MANUAL                                                                                                                                                                                                                                                                                                                                                                                                   | §7.12 step 3                   |
| password length             | with `SUPABASE_ACCESS_TOKEN`: the Auth config's `password_min_length` is 8 or more (#359). Without the token, MANUAL                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | §7.12 step 4                   |
| anonymous sign-ins          | with `SUPABASE_ACCESS_TOKEN`: the Auth config's `external_anonymous_users_enabled` is false, so nobody gets a signed-in session without an account (#359). Without the token, MANUAL                                                                                                                                                                                                                                                                                                                                                                                                     | §7.12 step 3                   |
| manual                      | Realtime public access, and SMTP and the rate limits                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | the step it names              |

**What `/api/health` shows, and to whom.** Anyone gets `{supabase, project, version, ready}`, cached for 5 seconds (`Cache-Control: public, max-age=5, s-maxage=5`). `ready` is true only when Supabase answers, every required variable is set, the demo account is off and sign-up is not refused for want of the Turnstile keys (§7.12 step 2); it deliberately does not say which variable is missing, since a list of absent secrets tells a stranger which feature is unprotected. With `Authorization: Bearer <CRON_SECRET>` the answer adds one boolean per variable, `demoAccount`, `signUpCaptcha` (`on`, `skipped`, `missing` or `misconfigured`), and for billing (#518) a boolean per `STRIPE_` variable in `billingEnv` and `stripe` (`off`, `incomplete`, `misconfigured`, `live_refused`, `test` or `live`), never cached; a wrong token gets `401` and nothing else. No value is ever returned, which a route test proves on the response bytes. The route has no rate limit of its own: it reads no table, the CDN absorbs repeats, and its one outbound call (Supabase's auth health) is made at most once every 5 seconds per server instance however often it is asked.

### 7.12 Open sign-up: the CAPTCHA and the hosted Auth settings (#359)

Sign-up is open from Sprint 13 (ADR 0009), and its form may say that an address already has an account. Three things stand in front of it: a CAPTCHA (Cloudflare Turnstile, free), the app's own limits (`src/lib/auth/signUpLimit.ts`: 150 tries per IP (raised from 60 by #409), 5 per IP and address, 10 per address, each per five minutes, counted in Postgres like the sign-in limits), and Supabase's own sign-up endpoint being closed, so nobody can create accounts with the publishable key and skip the first two. The app makes every account on its server through the admin API, which that setting does not touch: class invites and Add user keep working.

Locally none of this needs setting up: with both Turnstile variables empty the check is skipped, and `supabase/config.toml` already has `enable_signup = false` under `[auth]`. Do these before the sign-up page (#361) reaches production: until steps 1 and 2 are done, nobody can sign up there. Tick each one here in the PR that records it.

1. **[ ] Create the Turnstile widget.** Cloudflare dashboard (a free account is enough) → **Turnstile** → **Add widget**. Name `LeaRN`. Hostnames: the production domain only (today `learn-nine-alpha.vercel.app`); a token from a hostname that is not listed is refused, and listing `vercel.app` would admit every site on it. Add a custom domain here when one is added. Widget mode **Managed**. Create, then copy the **Site Key** and the **Secret Key**. The secret is shown again on the widget's settings page, where it can also be rotated. (Source: <https://developers.cloudflare.com/turnstile/get-started/>.)
2. **[ ] Vercel environment variables.** Vercel → project → Settings → Environment Variables, **Production** scope:
   - `NEXT_PUBLIC_TURNSTILE_SITE_KEY` = the Site Key. Public: it ships to the browser.
   - `TURNSTILE_SECRET_KEY` = the Secret Key. Server only: never give it a `NEXT_PUBLIC_` name.
     Set both or neither. With only one, sign-up refuses every request and the log line `[sign-up] the CAPTCHA is set up wrongly` names the missing one. With neither, the check is skipped everywhere but production; in production sign-up refuses every request ("Signing up is not working just now") and logs `[sign-up] the CAPTCHA is not set up in production` (owner decision, 2026-10-07). Leave both out of the **Preview** scope: a preview's hostname is not on the widget's list, so previews skip the check. Redeploy (the site key is baked in at build).
3. **[ ] Turn off public sign-up in Supabase.** In **both** hosted projects: Authentication → **Sign In / Providers** → **Allow new users to sign up** off, Save. Leave the **Email** provider itself enabled; turning that off stops everyone signing in. On the same page, **Allow anonymous sign-ins** off: an anonymous sign-in is a signed-in session with no account behind it, which nothing in the app uses (`enable_anonymous_sign_ins = false` in `supabase/config.toml`). After this, the only ways an account is made are the app's server and the dashboard's Add user.
4. **[ ] Minimum password length.** Same page → **Email** → **Minimum password length** 8 or more, in both projects (§7.6 asks for the same; the check now reads it).
5. **[ ] Check it.** With `SUPABASE_ACCESS_TOKEN` set, `pnpm golive:check` (§7.11) passes "Supabase's own sign-up endpoint is closed", "Supabase Auth refuses a password under 8 characters" and "Supabase anonymous sign-ins are off"; with `GOLIVE_HEALTH_TOKEN` set, it passes "the sign-up CAPTCHA has both Turnstile keys", which says the two variables reached the deployment, not that Cloudflare accepts them. Then, once #361 is live, open `/sign-up` on production: the widget appears above the button, and signing up works. A class invite link still signs a new student up.

If Cloudflare cannot be reached, sign-up is refused ("Signing up is not working just now") rather than let through; sign-in and class invites do not use the CAPTCHA and are not affected. The CAPTCHA cannot be taken off in production: with both variables deleted there, sign-up is refused as well. The app sends no Content-Security-Policy today; if one is added, it must allow `https://challenges.cloudflare.com` in `script-src` and `frame-src` (`TURNSTILE_CSP_SOURCES` in `src/lib/auth/turnstile.ts`).

### 7.13 Abandoned workspaces: reading a dry run, and turning deletion on (ADR 0012)

Once a day pg_cron can call `POST /api/cron/workspace-sweep`, which asks the database for abandoned self-registered workspaces: ones whose last teacher moved away more than 30 days ago (`memberless`), and ones made more than 90 days ago by a teacher who never confirmed their address, has not signed in for 90 days and never used it (`never_used`). The shared LeaRN workspace is never a candidate. **Nothing is deleted until step 5.** Until then every run is a dry run: it reports what it would delete and changes nothing. ADR 0012 lists exactly what a deletion removes; it cannot be undone except from the nightly backup (§7.10).

Needs migration `20261012000000_workspace_sweep` pushed to the hosted project, and §7.8 steps 1–3 done there (`CRON_SECRET` in Vercel, pg_cron and pg_net on). Before the migration the route answers `{"status":"not_available"}` and nothing else is affected.

1. **[ ] Look first, with no schedule and no route.** Supabase → SQL Editor:

   ```sql
   select * from public.sweep_abandoned_workspaces(false, 100);
   ```

   One row per workspace looked at: `org_id`, `rule` (`memberless` or `never_used`), `outcome` and `reason`. With `false` it writes nothing. `would_delete` is what a deleting run would remove. `skipped` is a workspace that matched a rule and was left, with why:

   | `reason`                 | What it means, and what to do                                                                                                                                                                                                         |
   | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | `enrolled_students`      | A class in it still has a student. Never deleted while that is so. A memberless workspace should not have one; look at it.                                                                                                            |
   | `student_unsafe`         | A student whose first workspace this was is only in classes of workspaces that are themselves emptied. Look at that student's classes.                                                                                                |
   | `teacher_tied_elsewhere` | Its teacher is named by rows in another workspace (they were once a member there), and deleting the account would change those. Left for you: delete the workspace by hand if you want it gone, or leave it.                          |
   | `locked`, `changed`      | Someone was using it at that moment (a teacher's browser refreshing its sign-in counts), or a write waited more than 2 seconds for a lock. It is looked at again the next day.                                                        |
   | `error_<code>`           | The deletion raised that Postgres error and was rolled back whole. `error_42501` on every `never_used` row means the database role may not delete from `auth.users`; the memberless rule is unaffected. Anything else is worth a bug. |

   To see what a row is before trusting it: `select name, created_at, emptied_at, founder_id from public.orgs where id = '<org_id>';` and, for its teachers, `select u.email, u.created_at, u.last_sign_in_at, u.raw_app_meta_data -> 'learn_email_unconfirmed' as unconfirmed from public.profiles p join auth.users u on u.id = p.id where p.org_id = '<org_id>';`

2. **[ ] Store the route's URL in Vault and schedule the job.** In the production project only, the same project and secret as §7.8 step 4 (`learn_cron_secret` is already there; do not create it again):

   ```sql
   select vault.create_secret('https://learn-tanner-nielsons-projects.vercel.app/api/cron/workspace-sweep', 'learn_workspace_sweep_url');
   select cron.schedule('learn-workspace-sweep', '17 9 * * *', $$select private.call_workspace_sweep_route()$$);
   ```

   Use the same host as `learn_reminders_url`. 09:17 UTC is the small hours in Denver; any time of day works. `select jobname, schedule, active from cron.job;` then lists three jobs, not the two of §7.8 step 5.

3. **[ ] Check the call.** `select private.call_workspace_sweep_route();` answers `queued` (otherwise `no_pg_net`, `no_vault` or `not_configured`, as in §7.8 step 5). A few seconds later `select status_code, content from net._http_response order by created desc limit 1;` shows `200` and counts only, such as `{"status":"ok","mode":"dry_run","counts":{"memberless":{"would_delete":2,"deleted":0,"skipped":0},"never_used":{"would_delete":1,"deleted":0,"skipped":0}}}`. `"mode":"dry_run"` is the thing to read: it must say that until step 5. `{"status":"not_available"}` means the migration is not applied; `401`, the secrets differ; `503`, `CRON_SECRET` is missing; `429`, more than 6 runs in an hour. The URL in Vault must be `https://`: with anything else the function answers `not_configured` and sends nothing.

4. **[ ] Read dry runs for a while.** Vercel → project → Logs, search `[workspace-sweep]`. Each run writes one line: the mode, the counts, and the ids under `wouldDelete`, `deleted` and `skipped` (ids only, never a name or an address). Look each `wouldDelete` id up with the queries in step 1 until the list is one you would delete yourself. A run looks at no more than 20 deletable workspaces, oldest first.

5. **[ ] Turn deletion on.** Only when step 4 reads right. First, on the same day: run the SQL dry run of step 1 once more and read every `would_delete` row, and take a fresh backup (§7.10: run the nightly backup workflow by hand and wait for it to finish), because a deleted workspace comes back from nowhere else. Then Vercel → project → Settings → Environment Variables → `WORKSPACE_SWEEP` = `delete`, **Production** scope only, then redeploy. The value must be exactly `delete`: lower case, no spaces, no quotes. Any other value, a trailing space included, is a dry run. The next scheduled run's log line says `mode: "delete"` and lists what went under `deleted`; at most 20 workspaces go per run.

**Local walk** (#518; Claude runs it on the owner's machine with the `learn-dev` sandbox key, never in CI). It proves the webhook, the sync and the catalog against a real sandbox before anything live exists.

1. `.env.local` has the local stack's Supabase variables (`pnpm exec supabase start`, then `supabase status -o env`), `SUPABASE_SECRET_KEY`, and the sandbox's `STRIPE_SECRET_KEY=sk_test_…`. No `VERCEL_ENV`: a live key would be refused, a test key runs.
2. `pnpm stripe:catalog`: three `CREATED` lines the first time, three `FOUND` lines on a second run.
3. Terminal 1: `pnpm dev`. Terminal 2: `stripe listen --events checkout.session.completed,customer.subscription.created,customer.subscription.updated,customer.subscription.deleted,customer.subscription.paused,customer.subscription.resumed,customer.subscription.trial_will_end,invoice.paid,invoice.payment_failed,invoice.payment_action_required --forward-to localhost:3000/api/stripe/webhook` (Stripe CLI 1.55 and later refuse to start without `--events`; these are the ten of step 6 below); copy the `whsec_…` it prints into `.env.local` as `STRIPE_WEBHOOK_SECRET` and restart `pnpm dev`. `curl -s -H "Authorization: Bearer $CRON_SECRET" localhost:3000/api/health` should show `"stripe":"test"`.
4. A signature check: `curl -s -X POST localhost:3000/api/stripe/webhook -d '{}'` answers `400 {"error":"invalid_signature"}`.
5. A customer the sync can place. Pick a self-registered workspace and its founder in the local database (`select id, founder_id from public.orgs where self_registered limit 1;`), then `stripe customers create --email founder@example.test -d "metadata[org_id]=<org id>" -d "metadata[profile_id]=<founder id>"`. This is the contract the Checkout route (#519) will follow.
6. A trialing subscription for it: `stripe subscriptions create --customer cus_… -d "items[0][price]=$(stripe prices list --lookup-keys learn_monthly_v1 | jq -r '.data[0].id')" -d trial_period_days=7`. `stripe listen` shows `customer.subscription.created` answered `200`. Check: `select status, trial_end, current_period_end, price_lookup_key, livemode from public.workspace_billing;` shows `trialing`, a trial end 7 days out, `learn_monthly_v1`, `false`; and `select public.may_start_trial('<founder id>', '<org id>');` (as the service role, or in the SQL editor) is now `false`.
7. Duplicates and order: in the Stripe dashboard → Workbench → Events, **Resend** the `customer.subscription.created` event. It answers `200` and `workspace_billing.updated_at` does not move. Then `stripe subscriptions cancel sub_…` and resend the older `created` event once more: the row stays `canceled`.
8. Each handled type answers `200`: `stripe trigger invoice.paid`, `stripe trigger invoice.payment_failed`, `stripe trigger checkout.session.completed`. Their customers have no `org_id`, so the log says `customer has no org_id in its metadata` and nothing is written; that is the expected answer for a customer the app did not make.
9. Record the walk (commands, the `200`s, the row before and after) in the PR that closes #518's follow-up, then delete the test customer.

**Turning it off again:** delete `WORKSPACE_SWEEP` (or set it to anything else) and redeploy: dry runs resume. To stop the calls as well: `select cron.unschedule('learn-workspace-sweep');`. Never set `WORKSPACE_SWEEP` in the Preview scope: until the §7.3 split a preview shares production's database.

**What is never swept:** a workspace that is not self-registered; one with a student in any class; one whose teacher confirmed their address or signed in within 90 days; and a workspace with no teacher and no `emptied_at` (its founder's account was deleted by hand). For that last kind, `update public.orgs set emptied_at = now() where id = '<org_id>';` starts its 30 days.

**Students.** No student account is ever deleted. A student whose first workspace is deleted is pointed at the workspace of a class they are in; one who is in no class at all goes back to having no role and sees the Welcome page, where a class code makes them a student again.

### 7.14 AI import: the key, the cap, the push and the spend limit (ADR 0008, Sprint 12)

**Import with AI** on a quiz sends a teacher's documents to Claude (Sonnet 5.5) on the owner's Anthropic key. Until steps 1 to 3 are done it does nothing on a deployment: the link is not shown and its pages are not found. Every step here is the owner's; nothing in it is automated. Tick each one in the PR that records it.

1. **[ ] Push the commit migration** (row 56, `20261015010000_ai_import_commit`, #348) from an up-to-date `main` (§7.4: `git pull` first, then `pnpm exec supabase db push`; the output must name the migration). It adds `import_ai_batch`, the Storage clean-up queue and the daily `learn-ai-import-sweep` job, which deletes an import left open and untouched for 7 days. Check: `select jobname, schedule, active from cron.job where jobname = 'learn-ai-import-sweep';` shows `23 3 * * *`, active. Without this migration a teacher can upload and review but **Import** fails.
2. **[ ] The key.** Anthropic console → **API Keys** → Create key, named `learn-production`. Vercel → project → Settings → Environment Variables, **Production** scope: `ANTHROPIC_API_KEY` = the key. Server only: never a `NEXT_PUBLIC_` name. Leave it out of **Preview**: until the §7.3 split a preview shares production's database and its caps; a preview can use the fake client instead (below). Redeploy. Leave `AI_IMPORT_ENABLED` unset (on wherever the key is set); `false` turns AI import off everywhere at once, before any call.
3. **[ ] Turn it on per workspace.** It is off for every self-registered workspace, so open sign-up cannot spend the key. In the SQL Editor: `update public.orgs set ai_import_enabled = true where id = '<org_id>';`. The shared LeaRN workspace has it on already (S13 owner step 2). To turn one off again, set it to `false`: its teachers lose the link at once, and open imports wait.
4. **[ ] The cap.** Each workspace may spend about **$10 of estimated cost a month** (`orgs.ai_import_monthly_cap_usd`, default `10.00`; about 40 case studies or 400 to 900 standalone questions). A reservation is taken before each call and settled to the real tokens after, so concurrent calls cannot overspend. To change one workspace: `update public.orgs set ai_import_monthly_cap_usd = 20 where id = '<org_id>';`. An optional page cap is off (`ai_import_monthly_page_cap` null). What was spent this month: `select o.name, u.cost_used_usd, u.calls from public.ai_usage u join public.orgs o on o.id = u.org_id where u.month = date_trunc('month', now())::date;`.
5. **[ ] The spend limit, the backstop.** Anthropic console → **Settings → Limits** (or **Billing**) → set a monthly spend limit a little above what the caps add up to, for example $10 times the workspaces with AI import on, plus a margin. If Anthropic refuses a call for the limit, the teacher sees "Claude is unavailable right now. Try again later; nothing was charged for the part that failed."
6. **[ ] Check it.** On production, as a teacher of a workspace with AI import on: a quiz shows **Import with AI**, the upload page says "About 40 documents left this month", and a short `.md` of two questions reaches **Ready for review** within a minute. Then **Discard this import**.

**AI drafting (ADR 0018, #621).** Suggesting a rationale and writing a variant use the same key, the same workspace switch (`orgs.ai_import_enabled`) and the same monthly cap as import: one allowance a month for both, counted on the same `ai_usage` row, each reservation marked with its kind. It is off unless `AI_DRAFT_ENABLED=true` (server only, never `NEXT_PUBLIC_`), so it ships dark; with the flag off the drafting buttons are not shown. `AI_IMPORT_ENABLED=false` does not turn drafting on or off. It may be set in **Preview** (with `AI_IMPORT_FAKE=1`) and on staging for testing; set it in **Production** only after the drafting eval passes (#624). Each teacher may make 30 drafting calls of each kind an hour (`ai_draft_rationale`, `ai_draft_variant`, failing closed). It needs migration `20261126000300_ai_usage_kind` (row 71) pushed to the project first: until then a drafting reservation fails as unavailable and nothing is sent, and import is unaffected.

**Previews.** With `AI_IMPORT_FAKE=1` in the **Preview** scope (then redeploy the preview), a preview answers every Claude call from a fake client that reads numbered headings such as `## Question 3` (`src/lib/ai/fakeClaude.ts`). It never makes a network call, and it is refused on production. That is how the S12 demo runs without the key. The fake still counts against the workspace's cap, at about $0.004 a call.

**Files.** Uploaded documents are deleted when an import is imported or discarded. One the sweep deletes is queued and removed at that workspace's next import or discard (docs/audits/S10-security.md, Sprint 12). `select count(*) from public.ai_import_object_deletes;` shows how many are waiting.

### 7.15 Billing: the Stripe sandbox, the live account, the webhook and turning enforcement on (ADR 0016, S15)

A workspace pays $39.99 a month after a 7-day free trial, through Stripe's hosted Checkout and Customer Portal. ADR 0016 has the rules. Every step here is the owner's; Claude never runs anything against Stripe or a hosted project. Tick each one in the PR that records it.

**Billing ships switched off.** Until step 11, `BILLING_ENFORCED` is unset and `private.billing_config.enforced` is false, so no teacher is refused anything whatever their billing row says. Steps 1 and 2 are for local development and can be done at any time. **Steps 3 to 11 wait for two things, in this order: the production split (§7.3, #515) and the domain `learnursing.app` (#516).** Until the split a preview writes to production's database, so no Stripe key of either kind goes into Vercel **Preview**, now or later, until #515 is done and this section says otherwise. Steps that need code not yet merged name its issue.

1. **[x] A sandbox for development.** Stripe dashboard → account menu (top left) → **Sandboxes** → **Create sandbox**, type **General**, name `learn-dev`. Open it → **Developers** → **API keys** → copy the **Secret key** (`sk_test_…`). Give it to Claude for local development only: it goes in `.env.local` as `STRIPE_SECRET_KEY`, never in Vercel and never in a commit. A sandbox moves no money and is separate from the live account; it can be deleted and made again. Then run the catalog script against it (#518): with the key in `.env.local`, `pnpm stripe:catalog` (or `node --env-file=.env.local scripts/stripe-catalog.mjs`). Since #660 (ADR 0020) it makes two products, **LeaRN Individual** and **LeaRN Team**, six USD prices by lookup key (Individual: `learn_individual_monthly_v1` $14.99/month, `learn_individual_annual_v1` $129/year, `learn_individual_semester_v1` $69 one-time; Team: `learn_monthly_v1` $39.99/month, `learn_team_annual_v1` $399/year, `learn_team_semester_v1` $199 one-time); since #666 also a third product, **LeaRN Program**, with three one-time yearly prices used only on invoices (`learn_program_s_v1` $1,800, `learn_program_m_v1` $3,600, `learn_program_l_v1` $6,000; §7.15a); and the Customer Portal configuration (plan changes stay off in the portal). Running it again changes nothing: each line says `FOUND`, `CREATED` or, once, `UPDATED` (the existing product, found by its metadata or by `learn_monthly_v1`, is renamed from "LeaRN workspace" to "LeaRN Team"; its $39.99 price is reused, never made again). A `MISMATCH` line (exit code 1) means something with that lookup key, product or portal metadata exists with other terms (amount, currency, interval, or one-time against recurring); the script never edits a price, and on any mismatch it writes nothing at all (the other lines say `SKIPPED`), so settle it in the dashboard and run it again. A new price needs a new lookup key.
2. **[x] Webhooks on your machine** (#518). Install the Stripe CLI (<https://docs.stripe.com/stripe-cli>), then `stripe login` and pick the `learn-dev` sandbox. With `pnpm dev` running, in a second terminal: `stripe listen --events <the ten events of step 6, comma-separated> --forward-to localhost:3000/api/stripe/webhook` (the full command is in **Local walk** step 3). It prints a signing secret (`whsec_…`); put it in `.env.local` as `STRIPE_WEBHOOK_SECRET` and restart `pnpm dev`. `stripe trigger customer.subscription.created` then sends a test event, and the terminal shows `200` for it. A `400` from the route means the secret in `.env.local` is not the one `stripe listen` printed. The full walk is **Local walk** below.
   The Billing section of `/author/workspace` (#519) shows its buttons only with both variables set; with neither, it shows the workspace's status and no button. Its Checkout asks every buyer to accept the terms (`consent_collection.terms_of_service: required`), and Stripe refuses to open such a Checkout until a **Terms of service** URL is set, in the sandbox too: in `learn-dev`, Settings → **Public details** → **Terms of service**, any URL will do there (`https://learnursing.app/terms` once #522 is live). If **Start your free trial** answers "Billing could not be opened just now", the server log line `[billing] checkout failed while creating the Checkout Session` with `StripeInvalidRequestError` is usually this.
3. **[x] Activate the account for live payments** (#516). Stripe dashboard, outside any sandbox → **Settings** → **Activate payments** (or the banner on Home). Business type and details, the bank account payouts go to, your identity, and the **Public details** customers see: business name `LeaRN`, support email, and the website `https://learnursing.app`. Settings → **Public details** also takes the **Terms of service** and **Privacy policy** URLs, `https://learnursing.app/terms` and `https://learnursing.app/privacy` (#522). Checkout shows both and asks every buyer to accept the terms (`consent_collection.terms_of_service: required`), so Checkout refuses to open until the terms URL is set.

   **Sign-up on the real domain first.** Cloudflare → **Turnstile** → the `LeaRN` widget → **Hostnames** must list `www.learnursing.app` (and `learnursing.app`), as well as any vercel.app address still in use (§7.12 step 1). A token from a hostname that is not listed is refused, so without it nobody can sign up on the domain the pricing page sends them to. Check: sign up at `https://www.learnursing.app/sign-up` with a fresh address.

4. **[x] The statement descriptor.** Settings → **Public details** → **Statement descriptor**, for example `LEARNURSING`. It is what a teacher sees on their card statement. Stripe shortens it to its first 10 characters when it adds a suffix, and when a free trial converts it shows the shortened prefix followed by `* TRIAL OVER`, so choose one whose first 10 characters still read well that way (`LEARNURSIN* TRIAL OVER`). Set the **shortened descriptor** to the same first 10 characters.
5. **[x] The live catalog** (#518). Developers → **API keys** → **Create secret key** for this one run, or use the restricted key of step 7 if it already has write access to products, prices and portal configurations. `STRIPE_SECRET_KEY=sk_live_… node scripts/stripe-catalog.mjs --live` (the script refuses a live key without `--live`, and `--live` with a test key). Check: Product catalog shows **LeaRN Team** (`learn_monthly_v1` $39.99 monthly, `learn_team_annual_v1` $399 yearly, `learn_team_semester_v1` $199 one-time) and **LeaRN Individual** (`learn_individual_monthly_v1` $14.99 monthly, `learn_individual_annual_v1` $129 yearly, `learn_individual_semester_v1` $69 one-time); Settings → **Billing** → **Customer portal** shows the configuration the script made. **#660 re-run:** this step was first done with one price; after #660 merges, run the same command once in the `learn-dev` sandbox (`pnpm stripe:catalog`) and once live, which adds the five new prices and the Individual product and renames the existing product to LeaRN Team without touching `learn_monthly_v1`. The `learn-production` restricted key cannot write Products or Prices, so the live run needs a temporary secret key (delete it afterwards). Delete any temporary key afterwards. Never edit the price in the dashboard: a new price is a new lookup key, made by the script. **#660 re-run: done 2026-12-03**; the six plan prices above are in the catalog. **#666 re-run:** after #666 merges, run it again the same way, once in `learn-dev` and once live; it adds only **LeaRN Program** and its three prices and reports everything else `FOUND`. §7.15a step A has the check.
6. **[x] The live webhook endpoint** (#518). Developers → **Webhooks** → **Add destination** → **Your account**, API version `2026-09-30.endive` (if the dashboard no longer offers it, the newest `endive` release: the live endpoint `learn-production` was made 2026-11-24 on `2026-11-18.endive`, because the webhook re-reads customers and subscriptions from Stripe instead of trusting the event body), endpoint URL `https://www.learnursing.app/api/stripe/webhook`, **with `www`**. The bare `learnursing.app` answers with a 308 redirect to `www`, and Stripe does not follow redirects: an endpoint without `www` fails every delivery, so no payment ever gives a workspace access. Select exactly these events: `checkout.session.completed`; `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `customer.subscription.paused`, `customer.subscription.resumed`, `customer.subscription.trial_will_end`; `invoice.paid`, `invoice.payment_failed`, `invoice.payment_action_required`. Create, then **Reveal** the signing secret. Vercel → project → Settings → Environment Variables, **Production** scope only: `STRIPE_WEBHOOK_SECRET` = that secret. The route must answer Stripe without a Vercel login: the custom domain is public, and the route is excluded from `src/proxy.ts`; do not point the endpoint at a preview URL. **Vercel deployment protection must not cover it**: Vercel → project → Settings → **Deployment Protection** must leave the production domain unprotected (Standard Protection, which covers previews and generated URLs only, is fine; anything that also protects production is not). If it is covered, Stripe gets a 401 or a login page, never reaches the route, and the dashboard shows every delivery failing. A protection bypass token is not a fix: Stripe cannot send it.
7. **[x] The live key.** Developers → **API keys** → **Create restricted key**, named `learn-production`. Write access to **Customers**, **Checkout Sessions**, **Customer portal** and **Subscriptions**; read access to **Prices**, **Products**, **Invoices** and **Events**; nothing else. The webhook (#518) only reads **Customers** and **Subscriptions**; the writes are for Checkout and the portal (#519) and for cancelling a deleted workspace's subscription (#521). Nothing in the app reads Products, Invoices or Events, so those three can be left off; add one back only if a later issue says it needs it. Vercel, **Production** scope only: `STRIPE_SECRET_KEY` = the `rk_live_…` key. Redeploy. Since #660 the prices' lookup keys are code (`PRICE_LOOKUP_KEYS` in `src/lib/billing/stripeConfig.ts`) and **`STRIPE_PRICE_LOOKUP_KEY` is no longer read**: once #660 is released to production, delete it from Vercel (Production, and Preview if it is there); `/api/health` reports the map instead (`stripePrices`). The app refuses a live key on anything but Production (#518), so a copy in Preview would only stop billing working there.
8. **[x] Retries and Stripe's own emails.** Settings → **Billing** → **Revenue recovery** → **Retries**: **Smart Retries**, **8** tries within **2 weeks**, then **cancel the subscription**. A workspace keeps access while `past_due`, so this is the 2 weeks a failing card has before the workspace becomes read-only. On the same pages turn on the customer emails for **failed payments** and **expiring cards**, and under **Subscriptions and emails** the **reminder email before a free trial ends**. Stripe sends these, not the app; the app's own trial banners are #522.
9. **[x] Decide on Stripe Tax.** Settings → **Tax**. Off at first is acceptable: no tax is collected and nothing else changes. Turning it on costs 0.5% of each payment and needs your tax registrations entered first. Record the choice here, with the date: **off**, 2026-11-24.
10. **[x] Tell the production database it is live** (#517). In the production project only, after the split (§7.3), SQL Editor: `update private.billing_config set livemode = true;`. Check: `select livemode, enforced from private.billing_config;` shows `true`, `false`. Without this the production database would accept only sandbox subscriptions, and a paid workspace would have no access once enforcement is on. Never run it on the development project.
11. **[ ] Turn enforcement on** (#521), only after #523's sandbox walk has passed, steps 3 to 10 are ticked and row 67 of §7.2 is applied. Vercel → `BILLING_ENFORCED` = `true` (exactly `true`: any other value, `TRUE` or `1` included, leaves it off), **Production** scope only, and in the production project's SQL Editor `update private.billing_config set enforced = true;`, then redeploy. Both are needed: the first makes the app show read-only, the second makes the database refuse the writes. Check as a teacher of a workspace with no grant and no subscription: the library opens, **New** quiz is refused with one sentence and a link to Billing, and a student of that workspace still finishes an open assignment.
12. **[ ] Delete `STRIPE_PRICE_LOOKUP_KEY`** (#669), once the release that carries #660 is live on www.learnursing.app (§7.16), whatever the state of step 11. Vercel → Settings → Environment Variables: delete `STRIPE_PRICE_LOOKUP_KEY` from **Production**, and from **Preview** if it is there; skip this if it is already gone. Nothing reads it since #660 (step 7), so no redeploy is needed. Check: with a live `STRIPE_SECRET_KEY` in the shell, `pnpm golive:check` (§7.11) passes "the Stripe account has every plan price" except, until §7.15a step A is done, for the three Program prices it names as missing.

**Turning it off again:** delete `BILLING_ENFORCED` and redeploy, and `update private.billing_config set enforced = false;`. Every workspace can write again at once; nothing in Stripe changes and no subscription is cancelled.

**Free access.** The shared LeaRN workspace is exempt and every workspace that existed when #517's migration ran is grandfathered, both until revoked. **Give and revoke free access on the owner's People page** (§7.6, #689, row 83): it writes the same grant a beta pass does, emails the person who started the workspace, and lists every active grant with its end. The scripts below stay as the fallback. Beta testers can still get a private link from `scripts/beta-pass.mjs issue <email> "<note>"` (#520); `list` shows every pass and `revoke <email>` ends one and its access. To see every grant: `select o.name, g.kind, g.reason, g.created_at, g.revoked_at from public.access_grants g join public.orgs o on o.id = g.org_id order by g.created_at;`.

**Beta passes, step by step** (#520). Row 65 of §7.2 must be applied to the project first. The script talks to whichever project `.env.local` names, with `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SECRET_KEY`, and prints that project's host before it does anything: check it. `issue` also needs `SITE_URL`, the site's https address (`https://learnursing.app` once #516 is done; `http://localhost:3000` against a local stack), which the link starts with. Until the production split (§7.3) the development and production databases are one, so a pass issued from `.env.local` is a production pass.

1. **Issue.** `pnpm beta-pass issue tester@school.edu "Spring pilot, Mercy College"` (or `node --env-file=.env.local scripts/beta-pass.mjs issue ...`). It prints one link, `<SITE_URL>/b/<token>`, once. The database keeps only the token's SHA-256, so the link cannot be shown again: copy it and **send it yourself**, from your own email, to that address and no other. The app does not send it (its mailer runs inside a request, not from a script). An unused link stops working after 30 days; issuing to an address that already has an unused, unexpired pass is refused until you revoke it.
2. **What the tester does.** They open the link. Signed out, they sign in or make a teacher account there and come back to it; signed in as that address, as the teacher who started their workspace, they press **Accept** and land in their quizzes. Their workspace then has a `beta` grant with no end date. Anyone else, and any link that is used, revoked, expired or mistyped, sees only "This link cannot be used": the page never says which, so if a tester reports it, check `list` for their pass's state and that they signed in with the address it was issued to.
3. **List.** `pnpm beta-pass list` prints every pass, newest first: its state (`pending`, `expired`, `redeemed`, `revoked`), the address, the date, the workspace it was used for, whether that workspace's access is still on, and the note. It never prints a link.
4. **Revoke.** `pnpm beta-pass revoke tester@school.edu` revokes every pass for the address and the free access any of them gave. Nothing is deleted. Once enforcement is on (step 11), that workspace has no access until it subscribes; what its teachers are shown when that happens is #522.

**Semester codes** (#663, ADR 0020). The semester pass (Individual $69, Team $199, one payment, 5 months, no renewal) is never advertised: the owner gives a prospect a single-use code. Row 77 of §7.2 must be applied first; the script talks to whichever project `.env.local` names and prints its host first, as `beta-pass` does. `pnpm offer-code issue --offer team_semester --email head@school.edu --note "Mercy pilot"` (`--offer individual_semester` for one teacher; `--email` binds the code to that sign-in address and may be left off; `--note` is optional) prints one code, `SEM-XXXX-XXXX-XXXX`, once: the database keeps only its SHA-256, so give it to the prospect yourself. An unused code stops working after 30 days. The person who started the workspace types it under **Have a code?** in Billing and pays once through Checkout; the webhook's `checkout.session.completed` (already one of step 6's events) grants the pass, and paying again with a new code before a pass ends adds 5 months to its end. Every refusal reads the same ("This code cannot be used"), and tries are limited to 10 per network in 15 minutes. `pnpm offer-code list` prints every code (state, offer, address or "any address", date, workspace, whether its pass is on, note, id), never a code; `pnpm offer-code revoke <id|code>` revokes an unused code. A used code is paid for and is not revoked; to end a pass early, revoke its grant by hand (`update public.access_grants set revoked_at = now() where source_ref = '<cs_… id>';`) and refund in Stripe.

**Program trials and contracts** (#664, ADR 0020). Program is sold to nursing schools by you, never priced in the app; row 78 of §7.2 must be applied first. A school is named by the address of the teacher who started its workspace and still teaches in it; any other address is refused. Bands: **S** 15 teachers, **M** 40, **L** 80, **XL** an explicit `--cap` from 1 to 500. Like `beta-pass`, `pnpm program` talks to the project `.env.local` names and prints its host first: check it. Dates are days in Mountain time; a contract counts through the end of its `--ends` day.
**Program trials and contracts** (#664, ADR 0020). Program is sold to nursing schools by you, never priced in the app; row 78 of §7.2 must be applied first. **The People page is the primary path** (§7.6, #689, row 83): **Give a Program**, **Extend** and **Revoke** on the founder's row call the same functions and email the founder. `pnpm program` stays as the fallback, and is still the way to replace a live Stripe subscription with a contract (`--replace-subscription`). A school is named by the address of the teacher who started its workspace and still teaches in it; any other address is refused. Bands: **S** 15 teachers, **M** 40, **L** 80, **XL** an explicit `--cap` from 1 to 500. Like `beta-pass`, `pnpm program` talks to the project `.env.local` names and prints its host first: check it. Dates are days in Mountain time; a contract counts through the end of its `--ends` day.

1. **Trial.** `pnpm program trial head@school.edu --band M --note "Mercy College pilot"`. 30 days, no card, one per workspace ever (a revoked trial still counts).
2. **Contract.** `pnpm program contract head@school.edu --band L --starts 2027-01-01 --ends 2027-08-31 --ref INV-1042 --note "Mercy College"`. It replaces an open trial; a second open contract is refused (extend it, or revoke it first). Several campuses: one `contract` per campus founder with the same `--ref`. If the workspace has a live Stripe subscription (trialing, active or past due), it stops and grants nothing; add `--replace-subscription` to grant the contract and set that subscription to cancel at the end of its period, which needs `STRIPE_SECRET_KEY` in the same mode as the subscription.
3. **Extend.** `pnpm program extend head@school.edu --ends 2028-08-31` moves the open contract's last day.
4. **List.** `pnpm program list` prints every Program trial and contract, newest first: state, kind, founder, workspace, teachers, dates, contract reference and note.
5. **Revoke.** `pnpm program revoke head@school.edu` ends the workspace's Program trial and contract. Nothing is deleted. Teachers then have the cap of whatever else the workspace has (10 with nothing).

**Invoices for a school** (#666). `pnpm program invoice` drafts a Program invoice in Stripe; §7.15a has the whole sale, from trial to renewal.

### 7.15a Selling a Program (#666, ADR 0020)

Program is sold by you to a nursing school and paid once a year by invoice: net 30, by US bank transfer, ACH or check, against a purchase order if the school uses one. It is never priced on the site or in the app. The prices and the discount playbook are in `docs/sales/README.md` (internal; never sent). Nothing in this section grants access by itself: a paid invoice changes nothing in the app, and the webhook logs and ignores `invoice.*` events for an invoice without a subscription. Access is `program contract`, run by you when the school signs. Claude never runs any of this against Stripe or a hosted project.

**Before the first Program invoice (owner steps, once per Stripe account; tick in the PR that records them):**

- **A. [ ] The Program catalog.** Run the catalog script again after #666 merges: `pnpm stripe:catalog` in the `learn-dev` sandbox, then `STRIPE_SECRET_KEY=sk_live_… node scripts/stripe-catalog.mjs --live` with a temporary secret key (§7.15 step 5; delete the key afterwards). It adds the product **LeaRN Program** and three **one-time** USD prices: `learn_program_s_v1` $1,800, `learn_program_m_v1` $3,600, `learn_program_l_v1` $6,000. They are one-time, not recurring, on purpose: a recurring price can only bill through a subscription, and a school is invoiced once a year by hand; a one-time price can sit on an invoice item and nothing renews on its own. XL is quoted per school and has no price in the catalog. Check: every other line says `FOUND`, these four say `CREATED`, and a second run says `FOUND` for all.
- **B. [ ] Bank transfers and ACH for invoices, live.** Stripe dashboard (live, outside any sandbox) → Settings → **Payments** → **Payment methods**: turn on **ACH Direct Debit** (`us_bank_account`) and **Bank transfers** (`customer_balance`, US bank transfer). Then Settings → **Billing** → **Invoices** → **Default payment terms** 30 days, and confirm both appear as payment methods for invoices. Stripe may ask for more business details before bank transfers are enabled; the invoice command asks for exactly these two methods, and Stripe refuses to finalize an invoice whose methods are off. Do the same in `learn-dev` to try it end to end with test bank details.
- **C. [ ] The mailing address for checks.** The invoice footer says checks go to `[mailing address]`, a placeholder in `scripts/program/invoice.mjs` (`INVOICE_FOOTER`). Replace it in a PR with the address checks should go to (a business address or PO box, not a home address you do not want printed), before the first live `--send`. Bank and routing numbers never go in the footer or the repo: Stripe prints the school's own transfer details on the hosted page.
- **D. [ ] A key for invoicing.** The `learn-production` restricted key (§7.15 step 7) cannot write invoices. For each invoicing session use a temporary secret key, or make a second restricted key `learn-invoicing` with write access to **Customers**, **Invoices** and **Invoice items** and read access to **Prices**, kept only on your machine (never in Vercel, never in a commit). Put it in `.env.local` as `STRIPE_SECRET_KEY` for the run only; `.env.local` must name the production Supabase project for a live invoice, since the command reads the school's workspace from it.

**The sale, step by step:**

1. **Trial.** `pnpm program trial head@school.edu --band M --note "Mercy College"` (§7.15, Program trials). 30 days, no card.
2. **Quote.** Copy `docs/sales/quote-template.md`, fill in every `[bracketed]` field, keep one line per discount the school gets, and send it as a PDF. Apply the playbook in `docs/sales/README.md`; the floor is checked again by the command in step 3. The quote expires 30 days after it is issued: an invoice for an expired quote needs a new quote first. Founding places (the first 10 schools) are counted by you, outside the repo; the command does not count them.
3. **Draft the invoice** when the school accepts. With the key of step D in `.env.local`:
   `pnpm program invoice head@school.edu --band M --discount founding,multi_year_2 --po PO-123 --term-start 2027-01-01`
   - `--band S|M|L` uses the catalog price; `--band XL --amount 950000` takes the quoted yearly price in cents.
   - `--discount` takes a comma list: `founding` (20%), `multi_year_2` (10%) or `multi_year_3` (15%), `sign_by_5` or `sign_by_10`, `pilot` (one term at 40% of annual; on its own), `small_program` ($1,200 a year, band S only; on its own). Percentages are of list and add up. A first year under 70% of list is refused with the numbers, before anything is read or made; `pilot` and `small_program` are the playbook's exceptions.
   - `--po` goes on the invoice as the custom field **PO number**. `--term-start` sets the service period (one year from that day) and the description.
   - It finds the workspace by its founder's address, then reuses the Stripe customer the workspace's subscription uses (from `workspace_billing`), or one an earlier invoice made (`metadata.org_id`), or creates one with `metadata.org_id` and the founder's address, as Checkout does. It does **not** write `workspace_billing`: the webhook's sync is that table's only writer, and a customer without a subscription gives it nothing to write. A customer in the other Stripe mode than the key is refused.
   - It makes a **draft**: `collection_method: send_invoice`, due in 30 days, payable by ACH (`us_bank_account`) and US bank transfer (`customer_balance`), the footer with the check instructions, one line for the band's price and **one negative line per discount, each named** ("Founding school discount (20%, locked for 2 years)"), so the PDF shows every discount by name and amount, as the quote did. Nothing is finalized or emailed. It prints the customer, list and net, the invoice id and its dashboard link.
4. **Review.** Open the dashboard link. Check the customer's billing address and email (the school's accounts payable address, if they gave one: edit the customer), the lines against the quote, the PO number, and the total.
5. **Send.** Finalize and send it from the dashboard (**Finalize invoice**, then **Send invoice**), or delete the draft and run the same command again with `--send`, which finalizes it and emails it to the customer and prints the hosted page (a second run without deleting the draft makes a second invoice). Stripe emails the school the invoice and a link to pay by ACH or bank transfer; a check arrives by post and is marked **paid out of band** in the dashboard when it clears.
6. **Contract on signature.** When the school signs (the signed quote or its purchase order), `pnpm program contract head@school.edu --band M --starts 2027-01-01 --ends 2027-12-31 --ref <invoice number>` (§7.15, Program contracts). Do not wait for the payment: access follows the signature, and net 30 is the school's to use. If an invoice is never paid, `program revoke` ends the access.
7. **Renewal.** The renewal reminders 60 and 30 days before a contract's last day are #665: send a fresh quote at 60 days, and draft the next year's invoice (step 3, without `founding` after its two years) when it is accepted; then `program extend` once it is signed. Until #665 ships, `pnpm program list` shows each contract's last day.

A pilot invoice (`--discount pilot`) is one term at 40% of the annual price; when the school buys the year, credit the pilot in full on the first-year invoice by hand (a negative line named "Pilot credit" in the dashboard draft, before you send it).

### 7.16 Staging and releases (ADR 0017)

**How a change reaches teachers.** PR → its own preview → merge to `main` → **staging.learnursing.app**, with any new migration applied to `learn` by `staging-migrate.yml` → try it there → **Release** → www.learnursing.app.

**Releasing.** GitHub → Actions → **release** → Run workflow. Leave the commit blank to release what staging runs now (or `gh workflow run release.yml`). It waits for the owner's approval (the `release` GitHub environment), then refuses unless the commit is on `main`, passed CI's `check` job and is what staging's `/api/health` reports. It applies production's migrations (`PROD_DB_URL`), fast-forwards `production` to the commit, and waits until www.learnursing.app's `/api/health` reports it. The run's summary lists the commits released.

**Opening staging on a device.** Go to staging.learnursing.app. The first device: **Add this device**, give it a name, type the enrollment code (`DEVICE_GATE_ENROLL_CODE`, in Vercel Preview for branch `main`), **Create passkey**. Every later device: on a device already in, open `/device-gate/devices` → **Make an invite link**, and open the link on the new device within 24 hours. After that a device unlocks with its passkey; it stays in for 30 days. **Revoke** on the devices page locks a device out at once. To lock every device, change `DEVICE_GATE_SECRET` and redeploy staging.

**What staging needs, once (owner):**

1. **[ ] Vercel** (Claude can do these through the API): production branch `production`; the domain `staging.learnursing.app` on branch `main`; for Preview, branch `main` only: `SITE_URL=https://staging.learnursing.app`, `DEVICE_GATE_SECRET` (`openssl rand -hex 32`) and `DEVICE_GATE_ENROLL_CODE` (`openssl rand -hex 16`, kept in a password manager). Optionally the `learn-dev` sandbox keys: `STRIPE_SECRET_KEY` and the `STRIPE_WEBHOOK_SECRET` of a sandbox endpoint at `https://staging.learnursing.app/api/stripe/webhook`.
2. **[ ] GitHub:** `gh secret set STAGING_DB_URL --env staging` with `learn`'s session pooler string (Supabase → `learn` → Connect → Session pooler). Reset the database password to letters and digits only if it is not to hand: other characters must be percent-encoded in the URL, and a wrong one fails as `password authentication failed`. Then `gh workflow run staging-migrate.yml`. Environment `release` (done 2026-11-10): the owner as required reviewer, deployment branches `main` only. Leave the `Production` and `Preview` environments alone: they are Vercel's. The `production` branch and its deploy key: §7.17.
3. **[ ] Supabase `learn`:** Authentication → URL Configuration: Site URL `https://staging.learnursing.app`; Redirect URLs `https://staging.learnursing.app/**` and `https://*-tanner-nielsons-projects.vercel.app/**`. Authentication → Attack Protection: CAPTCHA off (staging sends none). Keep `cron.job` empty, so staging never sends reminders.
4. **[ ] The scrub** (§7.3a step 10). `learn` must hold only the owner's own accounts and test content. On 2026-11-10 one other person's account was left (a teacher, no student answers); the owner deletes it in `learn`'s SQL Editor with `delete from auth.users where email = '<address>';`. Their questions stay, with no author.

`/api/health` on staging reports `"project": "vauokqoyvewtzubqajgh"`; on www.learnursing.app, `"xptnbfrrqpzsdhuxilcr"`.

### 7.17 Collaborators: what write access can and cannot reach (2026-11-11)

Anyone with write access can push a branch, and a branch can carry a workflow that prints any **repository** secret. So no secret that reaches real people's data is a repository secret:

| Secret                                                    | Where it lives                      | Who can use it                                                                  |
| --------------------------------------------------------- | ----------------------------------- | ------------------------------------------------------------------------------- |
| `PROD_DB_URL`                                             | environments `backup` and `release` | jobs on `main` only; `release` also waits for the owner's approval              |
| `PRODUCTION_DEPLOY_KEY`                                   | environment `release`               | an approved release run on `main`                                               |
| `STAGING_DB_URL`                                          | environment `staging`               | jobs on `main` only                                                             |
| `BACKUP_AGE_RECIPIENT`, `VERCEL_AUTOMATION_BYPASS_SECRET` | repository                          | any workflow; neither reaches data (a public key, and previews that are public) |

**`production` moves only by the release.** Its ruleset forbids deletion, force pushes and every update except by the deploy key whose private half is `PRODUCTION_DEPLOY_KEY` (the public half is the repository deploy key "release: production branch"). Pushing to `production` by hand, as owner or collaborator, is refused. Rotating the key: `ssh-keygen -t ed25519 -N "" -f prodkey`, replace the deploy key with `prodkey.pub` (write access), `gh secret set PRODUCTION_DEPLOY_KEY --env release < prodkey`, delete both files.

**Changes to `.github/` need the owner.** `main` decides what the `backup` and `release` jobs run, and a collaborator can merge their own pull request once CI passes (approvals are 0). So `.github/CODEOWNERS` names the owner for `/.github/`, and the ruleset "main: code owners approve .github" requires a code owner's approval on any pull request that touches it. The owner (repository admin) may bypass it for their own pull requests. Everything else still merges on green CI alone.

**What review still has to catch.** Any app change runs with production's Vercel secrets once it is released. Read what a release contains before approving it: its run summary lists the commits.

### 7.18 Google sign-in (#710)

**Continue with Google** is on sign-in, sign-up, a class invite and a workspace invitation, and Sign-in and security on the account page has **Connected accounts** (Connect Google, Disconnect Google). All of it is hidden until `NEXT_PUBLIC_GOOGLE_SIGN_IN=1`, so the code can merge before the provider is on. How it works: the button posts to `continueWithGoogle` (`src/app/auth/google/actions.ts`), which seals what the person was doing (role, class code, `next`) into a signed ten-minute cookie and starts a PKCE trip through Supabase to Google. Google returns to `/auth/callback`, which exchanges the code, rechecks the intent and sends them on. An account Google has just made lands on `/auth/finish` (accept the Terms, choose a role, name) and the proxy lets it reach nothing else until it has. The same verified address is the same account: Supabase links a Google identity to the account that already has that address. The demo account stays password only.

Google Cloud project **absolute-access-516617-v0** already has the OAuth client **LeaRN web (Supabase)**, with redirect URIs `https://xptnbfrrqpzsdhuxilcr.supabase.co/auth/v1/callback` (production), `https://vauokqoyvewtzubqajgh.supabase.co/auth/v1/callback` (staging) and `http://127.0.0.1:54321/auth/v1/callback` (local), and JavaScript origins `https://www.learnursing.app`, `https://staging.learnursing.app` and `http://localhost:3000`. Tick each step here in the PR that records it.

1. **[ ] Rotate the client secret.** Google Cloud → APIs & Services → Credentials → **LeaRN web (Supabase)** → **Add secret**. Copy the new secret straight into step 2, then **delete the original secret** on the same page. The client id stays the same. Neither value goes in the repository, in `.env.example` or in a chat.
2. **[ ] Turn on the Google provider in both Supabase projects** (`learn` for staging first, then production): Authentication → **Sign In / Providers** → **Google** → enable, paste the client id and the new secret, leave **Skip nonce check** off, Save.
3. **[ ] Allow manual linking in both projects.** Same page → **Allow manual linking** on, Save. Connect Google on the account page needs it (`linkIdentity`); it only lets a signed-in account add an identity to itself. Locally `enable_manual_linking = true` is already in `supabase/config.toml`.
4. **[ ] Decide on new accounts from Google.** Supabase only makes an account through Google while **Allow new users to sign up** is on, and §7.12 step 3 turns it off so nobody can skip the CAPTCHA through Supabase's own sign-up endpoint (`pnpm golive:check` fails while it is on). With it off, Continue with Google signs in an account that already exists (any address that has one, linked automatically) and tells a new address to create an account with email first (`/sign-in?error=google-no-account`). Opening it to new Google accounts needs a decision and a follow-up issue (for example a Supabase "before user created" hook that refuses email sign-ups not made by the admin API); until then leave it off.
5. **[ ] Check the redirect allow list.** Authentication → URL Configuration in each project must already allow the app's `/auth/callback`: production `https://www.learnursing.app/**`; staging `https://staging.learnursing.app/**` and `https://*-tanner-nielsons-projects.vercel.app/**` (§7.16 step 3). The callback is on the host the button was pressed on, so a host missing here fails with Supabase sending the person to its Site URL instead.
6. **[ ] Set the flag in Vercel, Preview first.** Vercel → project → Settings → Environment Variables: `NEXT_PUBLIC_GOOGLE_SIGN_IN=1` in **Preview** (branch `main`, so staging), redeploy staging (the value is baked in at build), and try every way in on staging.learnursing.app: sign in, sign up as a teacher, a class invite, a workspace invitation, Connect and Disconnect on the account page. Then the same variable in **Production**, and release (§7.16).
7. **[ ] Publish the Google app.** Google Cloud → Google Auth Platform → **Audience** → **Publish app**, from Testing to In production. Basic scopes only (`openid`, `email`, `profile`): no verification review is needed for those. While it is in Testing only listed test users can sign in.

**Locally:** export `SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_ID` and `SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET`, set `enabled = true` under `[auth.external.google]` in `supabase/config.toml` without committing it (the CLI cannot read that boolean from an unset variable, so the committed file says `false`), `pnpm exec supabase stop && pnpm exec supabase start`, and put `NEXT_PUBLIC_GOOGLE_SIGN_IN=1` in `.env.local`. New Google accounts need `enable_signup = true` locally as well (step 4).

## 8. Working together day to day

- Pick a story from the sprint milestone, assign yourself, branch, PR. Two people never work on the same story.
- Small PRs (under ~400 lines changed) get reviewed same day. Big PRs wait.
- Merge conflicts: the person merging second resolves them on their branch, never on `main`.
- Never commit secrets, `.env.local`, screenshots of real people, or real patient data.
- If CI is red on `main` (should be impossible, but), fixing it is the top priority for whoever sees it first.

## 9. Sprint 0 checklist for this doc

- [x] Repo created, `main` protected with the settings in §4 (approvals temporarily 0, see §4)
- [x] PR template, CODEOWNERS, `.github/workflows/ci.yml` committed
- [x] commitlint + lint-staged hooks installed via Husky
- [x] Vercel project imported from GitHub; first preview and first production deploy verified
- [x] `.env.example` committed
- [ ] Collaborator invited to the GitHub repo (write) and has merged one small PR end to end
