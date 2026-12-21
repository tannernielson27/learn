# Compute pass 2026-12: builder briefs

This file lives only on the branch `audit/compute-2026-12`. It is never merged. Each cloud builder reads the common rules and its own section.

## Common rules (every builder)

**The pass.** Cut Vercel function and proxy invocations and Supabase round trips per page view, per submit and per idle hour, so the app scales on small instances. Nothing a user sees may change, and core behaviour stays the same.

**Read first.** `CLAUDE.md`, `AGENTS.md`, `docs/03-AGENT-WORKFLOW.md` (tests first) and `docs/perf-audit.md` (method: counted before and after). This Next.js version differs from what you know: read the matching guide under `node_modules/next/dist/docs/` before you rely on Next behaviour. Run `pnpm install --frozen-lockfile`.

**Limits.**

- `git push` works. `gh` does not. Do not open pull requests.
- No Docker and no Playwright here. CI runs pgTAP and the end-to-end tests. If your task has SQL, you cannot run it: match the existing test style exactly and re-read every statement.
- Never touch hosted Supabase, Vercel, Stripe or Anthropic.
- No dependency changes. No migration unless your section names one.
- Do not change scoring, answer-key handling, sign-in, row level security, grants or rate-limit thresholds unless your section says so. Answer keys never reach a student client before reveal.
- If a part cannot be done without a change a user could notice, leave that part and report why.
- Later migrations override earlier ones. Before you replace a function or policy, grep `supabase/migrations` for its latest definition and keep its signature, owner, security definer setting, `search_path` and grants.

**Branches.** One branch per task, each from `origin/main`, with the name your section gives. Push each branch as soon as its gates pass, before you start the next.

**Gates before each push.** `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm test`, `pnpm build`, `pnpm gallery:closed`. Never `--no-verify`.

**Commits.** Conventional Commits, header at most 72 characters. The body gives the counted before and after. End with a blank line, then `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

**Numbers.** Count, do not time. Use the counters that exist (`src/lib/testing/roundTrips.ts`, `src/lib/liveSupabase/testing/fakeSupabase.ts`, the `page.reads.test.ts` files) or add a test that counts calls. If a count shows no gain, drop the task and report the numbers. Do not invent numbers.

**Report (under 300 words; the log truncates).** Per branch: name, head sha, before and after counts with the test that counts them, commands passed, parts you left and why, anything you could not verify, risks, and the intended PR title.

## B2: live host and phone reads (no migration)

Two branches.

### Branch `perf/live-host-reads`

1. **Polls read too much and too long.** See `src/components/live/host/useHostRoom.ts:211-240` (tally poll, 3 s), `src/components/live/control/ControlItem.tsx:54-83` and `src/lib/liveSupabase/progress.ts:34-77`. The progress read fetches every answer in the whole session (up to 2,000 rows) every 3 s. The tally keeps polling while the question is paused or revealed, when the database refuses answers (`supabase/migrations/20260928000000_scored_reveal.sql:77-140`), contrary to the comment at `useHostRoom.ts:31`.
   - Filter the reads by the current position, so the tally, the results and the not-answered list need only that question's rows.
   - Share one read where two polls ask for the same rows.
   - Stop the tally poll while paused or revealed, after one final ask on the transition so the last number is right.
   - Keep a periodic participants read: phones on the HTTP fallback never track presence.
2. **Count writes.** At `src/lib/liveSupabase/hostTransport.ts:190-199` and `248-252`, every presence change rewrites the participant count on the public state row. That row goes to every phone, and both host windows report it. First find every screen that shows the count. If only the waiting and paused screens show it, report the count only while the session is in the lobby or paused, plus once on entering those states. If any running-question screen shows it, leave this part.
3. **Channel after the end.** The host never closes its Realtime channel after the session ends. Close it once the session has ended and the final state is on screen.

Count in tests: reads per console window per minute while collecting, while paused and while revealed; rows asked for per progress poll in a session of 100 students and 20 questions; count writes per presence change while a question runs.

### Branch `perf/live-phone-reads`

1. **End of session.** `supabase/migrations/20261024000000_class_live_sessions.sql:200-203` resets `reveal` when a session ends, so `src/lib/liveSupabase/participantTransport.ts:572-586` sends every phone to `/api/live/view` at the end. Phones close their channel only at token refresh, and then re-render the page (`src/components/live/phone/useStudentRoom.ts:184`). Client side only: treat `ended` as final. Do not fetch the view because of the end-of-session reveal reset, unless the end screen needs data the phone does not already hold. Close the channel once ended. The student must get exactly the same end screen and results as today: prove it with tests.
2. **Rejoin.** A rejoin makes two view calls (`participantTransport.ts:752-757` and `807`). Make it one.
3. **Record cache.** `src/lib/supabase/sessionRecord.ts:122-137` has no in-flight dedupe, so simultaneous first requests on a cold instance each read. Cache the promise. A rejected read must not stay cached.

Never close the channel on `visibilitychange` (see `docs/perf-audit.md`, "Out of scope").

Count in tests: view calls per phone at session end, view calls per rejoin, record reads for 50 concurrent first calls.

## B3: cron idle (one migration)

Branch `perf/cron-idle`, with one new migration `supabase/migrations/20261215010000_cron_idle.sql`. Also read `docs/adr/0007-scheduled-jobs.md` and the pgTAP tests under `supabase/tests/database` that cover reminders and cron (see how they stub `net.http_post` and Vault).

Aim: an idle cron tick costs nothing, and every reminder email and every auto-submit still happens in the same tick as today. Do not change what a reminder says, who gets one or when.

1. **Idle reminder tick.** `private.call_reminder_route()` (first defined in `20260924060000_assignment_reminders.sql:354-387`) runs every 15 minutes, always decrypts two Vault secrets and posts to `/api/cron/assignment-reminders`. The route then always makes four Supabase calls (`src/lib/reminders/cronRoute.ts:146-151`, `src/lib/assignments/submitAttempt.ts:99`, `src/lib/reminders/sendReminders.ts:191-192`): `hit_rate_limit`, `expired_open_attempts`, `enqueue_assignment_reminders` and `claim_assignment_reminders`. Return early, without reading Vault or posting, unless there may be work:
   - an outbox row that `claim_assignment_reminders` would claim (pending and due, or with an expired lease);
   - an open attempt that `expired_open_attempts` would return;
   - an assignment for which `enqueue_assignment_reminders` would create a row (the `reminder_owed` logic, same file lines 119-135, is the reference).

   The guard must be a superset of the route's real work: when unsure, post. Reuse the same predicates as those functions instead of deriving them again, so the two cannot drift, and say in a comment which function each check mirrors.

2. **Sweep.** The rate-limit sweep runs every 5 minutes (`20260925050000_rate_limit_sweep.sql:77`), although `hit_rate_limit` already deletes up to 20 expired rows per call (`20260925010000_shared_rate_limits.sql:113-121`). Verify from `hit_rate_limit`'s code that an expired row that lingers cannot count against anyone. If so, reschedule the sweep to hourly (same job name, so `cron.schedule` replaces it). If not, leave it and report.
3. **Run log.** Nothing prunes `cron.job_run_details`. Add a daily delete of rows older than 7 days: inside an existing daily private function if that is clean, otherwise a small new private function and job that follow ADR 0007.

Tests (pgTAP, in the style of the existing reminder tests): an idle tick posts nothing and reads no secret; each kind of due work still posts; the sweep schedule is hourly; the prune deletes only old rows. If `src/lib/supabase/database.types.ts` lists anything you changed, update it by hand (CI checks freshness). Prefer touching no TypeScript.

Counts for the commit body, counted from the code: per idle tick before = 1 HTTP post, 2 Vault reads, 1 Vercel invocation and 4 Supabase calls in the route; after = 0 of each. Sweep runs per day 288 to 24.

Add to the report: how the guard mirrors each function.

## B4: live submit in two round trips (one migration)

Branch `perf/live-submit-round-trips`, with one new migration `supabase/migrations/20261215020000_live_submit_begin.sql`. Also read the ADRs under `docs/adr` about live sessions and answer keys, and `docs/load-testing.md`.

Aim: a live answer submit costs two Supabase round trips instead of four, with identical scoring, identical refusals, and no answer key ever reaching a client.

`src/lib/liveSupabase/submitRoute.ts` makes four sequential Supabase calls per submit (around lines 47, 99, 118 and 154):

- `resume_participant`, which verifies the participant's cookie secret. Its latest definition is in `supabase/migrations/20260921000000_resume_participant_joined_at.sql:39-66` unless a later migration redefines it. It also updates `participants.last_seen_at`, a column nothing reads according to `20261013120000_open_session_view.sql:35` (confirm by searching `src` and `supabase`).
- reads for the session state and the item row;
- `record_session_response`.

Add one security definer function, executable by the service role only, following the grants and `search_path` conventions of the functions it stands in for. It verifies the participant secret exactly as `resume_participant` does (same comparison, same refusals), without the `last_seen_at` write, and returns in one call everything the route reads before scoring: the participant, the session state the route checks, and the item row for the current position. The route calls it once, scores with the same TypeScript scoring code, then calls `record_session_response` as today.

- Keep every existing function: other callers and older deployments still use them.
- Do not change `record_session_response`, the rate limit inside it, or what the route returns to the phone.
- The item row with its key stays on the server exactly as now.
- Do not add any cross-request cache of items.

Tests first:

- Route tests with the fake Supabase that count round trips per submit (4 before, 2 after).
- Route tests showing every refusal path returns the same status and body as before: wrong secret, ended session, paused, wrong position, already answered, rate limited, item missing.
- pgTAP tests for the new function: a wrong secret is refused; `anon` and `authenticated` cannot execute it; it returns the same data as the separate reads.
- Update `src/lib/supabase/database.types.ts` by hand.

Add to the report: the refusal paths you proved unchanged.

## B5: authoring renders and teacher shell reads (no migration)

Two branches.

### Branch `perf/one-render-per-action`

`src/components/authoring/CaseStudyBuilder.tsx:191`, `StepTypeChooser.tsx:26` and `AiImportEntryEditor.tsx:151` call `router.refresh()` after server actions that already call `revalidatePath`. The action's response already carries the fresh render (`node_modules/next/dist/docs/01-app/02-guides/server-actions.md`, around lines 36-47; confirm it yourself). `AiImportReview.tsx:185` and `229-285` run an action and then a refresh that re-reads up to 150 questions (`src/lib/aiImport/review/read.ts:103-108`).

- Drop the client refresh where the action already revalidates the route on screen. For each call site, check that the action's `revalidatePath` covers the current route. If it does not, keep the refresh.
- For the review actions, either let the action revalidate so one response carries the new render, or return the changed cards. Pick the smaller change.
- The screen must show the same thing after each action as it does today.

Count in tests: server renders per click, 2 before and 1 after, for each call site you change.

### Branch `perf/teacher-shell-reads`

Every teacher request runs a serial chain before the page's own work:

- `src/lib/authoring/session.ts:43` and `50`: `profiles`, then `workspace_access` when billing is enforced.
- `src/app/author/layout.tsx:19`, `26`, `29` with `src/lib/billing/requestAccess.ts:30-34`: `workspace_access`, then `access_grants`, then `is_platform_owner`.
- The library home (`src/app/author/page.tsx:95-124`) reads the teacher's own profile three times (`src/lib/onboarding/teacherWelcome.ts:77-81`, `src/lib/account/profileData.ts:23-27`).

Changes:

- Start independent reads together with `Promise.all`, but only where the second read does not need the first one's result to decide access. Do not change what is checked, or the order in which a refusal is decided.
- Share one own-profile read per request with React `cache()`, selecting the union of the columns the three callers need.

Count with the `page.reads.test.ts` pattern: round trips and serial depth per teacher page render, before and after.

## B6: quiz page reads and the rate-limit pre-read (no migration)

Two branches.

### Branch `perf/quiz-page-reads`

`src/app/author/banks/[bankId]/page.tsx:141-201` makes about 20 round trips per view, and every quiz action re-renders it.

- `item_banks` is read three times (`page.tsx:141`, `src/lib/authoring/libraryData.ts:123-127`, `src/lib/authoring/quizMoveData.ts:38-43`).
- The same full item rows are read twice (`src/lib/authoring/questionResultsData.ts:39-43`, `src/lib/authoring/banks.ts:192`).

Read the quiz once and the item rows once per request (a request-scoped `cache()` or pass the rows down). The page output must be identical. No new RPC.

Count with the existing `page.reads.test.ts` for this page: round trips before and after.

### Branch `perf/authoring-write-precheck`

`src/lib/authoring/rateLimit.ts:9-11` and `27-49`: `take_rate_limit` is asked before every authoring write at 12 call sites. Per its own comment it spends nothing, and the database refuses at the write anyway (SQLSTATE 54000, already handled).

- Drop the pre-check only where the write itself enforces the same limit and the 54000 error is already mapped to the same message the user sees today.
- Keep it before imports, and anywhere the write does not enforce the limit.
- Prove with tests that a limited user still gets the same message at each call site you change.

This is a rate-limit surface: be conservative. If you cannot prove a call site is enforced at the write, leave it.

Count in tests: round trips per write, before and after, per call site changed.

## B7: live state by broadcast (one migration). Start only when told.

Branch `perf/live-state-broadcast`, from `origin/main` after `perf/live-host-reads` and `perf/live-phone-reads` have merged. One new migration `supabase/migrations/20261215030000_live_state_broadcast.sql`. Also read the ADRs under `docs/adr` about the live channel and Realtime, and `docs/load-testing.md`.

Aim: phones and hosts receive live state through a Realtime broadcast sent from the database, not through `postgres_changes`, so the database stops polling its change log during a session. What people see, and when, stays the same.

Evidence:

- The `supabase_realtime` publication holds only `live.session_public_state` and `public.session_item_aggregates` (`20260920130000_live_responses_and_aggregates.sql:508-527`).
- Phones subscribe to `postgres_changes` on the first (`src/lib/liveSupabase/participantTransport.ts:727-741`). Hosts subscribe to both (`src/lib/liveSupabase/hostTransport.ts:213-247`). These are the only subscribers in `src`.
- The state row is written by the mirror trigger (`20260923010000_item_timer.sql:303-331`) and by `refresh_participant_count` (`20261016010000_room_count.sql:108-113`). Find the latest definitions.
- Both roles can already read broadcasts on the private topic `live:<session id>` (`realtime.messages` policies in `20261016010000_room_count.sql:264-271` and `20260921210000_private_live_channel.sql:104-112`).
- The host already counts tallies from `session_responses` by polling (`hostTransport.ts:516-529`).
- The hosted database has `realtime.send(payload jsonb, event text, topic text, private boolean)`.

Changes:

1. **Database.** After each write of the public state row, send the same public row with `realtime.send` to the private topic `live:<session id>`. Never include a key, a rationale or anything a phone may not see before reveal. Prefer one `after insert or update` row trigger on `live.session_public_state` itself that sends `to_jsonb(new)`: it covers every writer (the mirror trigger, `refresh_participant_count` and any later one) without touching the existing functions. The row is the one phones already receive through `postgres_changes`, and the topic has the same audience; confirm both. A failed send must never fail or block the write: catch it and raise a warning. Add an increasing sequence to the payload (reuse a column if one already orders the row's versions) so clients can drop a message that arrives out of order.
2. **Aggregates.** Phones can read the shared topic, so never broadcast aggregates on it. The host transport must keep calling its `onAggregate` listeners as today: `useHostRoom.ts:170` uses them and the conformance tests in `src/lib/live/roomConformance*.ts` expect them. `session_item_aggregates` is refreshed only when the `sessions` row changes (`20260920130000_live_responses_and_aggregates.sql:291-309`; check later migrations), and the host already reads the room on every state change (`hostTransport.ts:223-230`). So replace the `postgres_changes` source with a read of the session's aggregate rows inside that existing state-change read, then dispatch the rows that changed to the listeners. Row level security on that read stays as it is. If aggregates can change without a state change, keep the subscription and report.
3. **Clients.** Bind the `broadcast` event on the existing private channel and feed the same handler. Ignore a stale sequence. Make no `postgres_changes` subscription at all. The phone's extra read on the `system` message (`participantTransport.ts:752-757`, #193) exists because the replication subscription behind `postgres_changes` comes up after `SUBSCRIBED`; a broadcast needs no such wait, so one read once the channel has joined covers the same gap. Keep the re-read on join and rejoin, and the 4-second HTTP poll while the socket is down. Add no new periodic poll.
4. **Rollout.** The migration is applied before the new client code goes live, and old phones may still be connected. So leave both tables in the publication in this change. A later change removes them.

Tests:

- pgTAP: a state write produces one broadcast carrying the public row and no key columns; a failing send does not abort the write.
- Transport unit tests with a fake channel: a broadcast applies state; an out-of-order message is dropped; no `postgres_changes` subscription is made to the state table; a reconnect re-reads once.
- The load script is the live proof in CI (`.github/workflows/ci.yml:138` runs `pnpm load:live` against a local stack with Realtime). Its simulated phones and host subscribe on their own (`scripts/load-live/participant.mjs`, `scripts/load-live/host.mjs`): change them to listen the way the real clients now do, so the run fails if no broadcast arrives. Check `supabase/config.toml` (`[realtime]`) for anything the local Realtime needs for database broadcasts.
- `supabase/tests/database/live_private_channel.test.sql` already tests who may read the topic: extend it, do not weaken it.

Counts: `postgres_changes` subscriptions per phone (1 to 0) and per host window (2 to 0); messages per state write (unchanged); extra selects per state change per host window (0 to 1).

**Since this section was written, `main` changed under it.** Read the current code first.

- The phone transport now treats the end of a session as final and closes its channel then.
- A rejoin now makes one view read, when Realtime's `system` message says the `postgres_changes` subscription is back, with a 3-second fallback. With a broadcast there is no such message: replace that wait and its fallback with one read as soon as the channel has joined, on the first join and on every rejoin. The count of one view read per rejoin must hold.
- The host console now polls only while answers can land, makes one final ask after a pause or reveal, and closes its channel when it has watched the session end.

## B8: static landing and pricing pages (no migration)

Branch `perf/static-landing`. The owner has approved the one visible change: a signed-in visitor sees the signed-out link for a moment before it swaps.

`/` and `/pricing` are rendered by a function on every view, and the proxy runs for both, only so that one link can differ for a signed-in visitor.

- `src/app/page.tsx:21-22` and `src/app/(site)/pricing/page.tsx:174` read the visitor through `cookies()` and `headers()` (`src/lib/auth/visitor.ts`, `readLandingEntry`; `src/lib/supabase/server.ts:12,15`). That makes both routes dynamic.
- Both paths are in the proxy matcher (`src/proxy.ts:153-154`) and in `src/lib/deviceGate/sessionPaths.ts`.

Changes:

1. Prerender the signed-out version of both pages, so the build output marks `/` and `/pricing` static. Check the whole page for any other request-time read (prices, feature flags, search params) and keep its result correct.
2. Put the link that differs in a small client component. After hydration, a signed-in visitor gets the same label and destination they get today. A signed-out visitor, and any crawler, must cost no function call and no proxy call: decide "signed in" in the browser (for example from the presence of the session cookie, if script can see it). Only a visitor who looks signed in may make one small request for their entry. Do not change how sign-in sets or clears cookies. If the browser cannot tell without a change to sign-in, stop and report.
3. Remove both paths from the proxy matcher and from the device gate's session paths, for production hosts. The staging host is matched whole by its own rule: leave that alone, and check the staging gate still covers both pages.
4. Links to `/` and `/pricing` were set to `NO_EMPTY_PREFETCH` (`src/components/ui/linkPrefetch.ts`) because the targets were dynamic. They are static now: give those links the default prefetch back and update `linkPrefetch.test.tsx`.

Keep: page content, metadata, headings and every other link exactly as they are for a signed-out visitor.

Tests first:

- The two pages render without reading cookies or headers (a test that fails if the page module reaches `readLandingEntry` or the server client).
- The client component shows the signed-out link first and the signed-in entry after it learns the visitor is signed in; a signed-out visitor makes no request.
- The proxy matcher no longer lists the two paths; the staging host still gates them.

Counts for the commit body: build route table before and after (`ƒ /` and `ƒ /pricing` become `○`); function and proxy calls per signed-out view of each page, 1 and 1 before, 0 and 0 after.

Add to the report: how the browser decides the visitor is signed in, and anything a visitor with a pending Terms acceptance sees differently.

## B9: assignment autosave pause (no migration)

Branch `perf/assignment-autosave`. The owner has approved the visible change: the "Saved" note appears later.

A student's assignment answer is saved after every 800 ms pause: one function invocation and one RPC each time (`src/lib/assignments/autosave.ts:57`). There is no save when the page is hidden or left (`src/components/assignments/AttemptPlayer.tsx:130-137`).

Changes:

1. Lengthen the pause from 800 ms to 2,500 ms.
2. Save at once, without waiting for the pause, when the student moves to another question, and before a submit.
3. Save at once when the page is hidden or left (`pagehide`, and `visibilitychange` to hidden), with a request that survives the page going away (`fetch` with `keepalive`). Check the save route accepts it as it is. An answer in progress must never be lost because the pause was longer.
4. The status the student sees keeps the same states in the same order. Only its timing changes.

Do not change the save route, the submit path, scoring, rate-limit thresholds or what is stored. Practice and live sessions are out of scope.

Tests first, with fake timers:

- A burst of changes inside 2.5 s makes one save, carrying the last value.
- Moving to another question saves at once.
- Hiding or leaving the page saves at once with `keepalive`, and makes no second save for the same value.
- Unmounting with a change pending still saves it.
- A failed save is retried as it is today.

Counts for the commit body: saves for one scripted multi-part answer (for example six changes one second apart, then a move to the next question), before and after.

## B9b: fix-up for the autosave pull request (#733)

Check out the existing branch `perf/assignment-autosave` (do not branch from `main`). Add one new commit and push without force. A reviewer found the problems below in `src/lib/assignments/autosave.ts`, `src/lib/assignments/saveClient.ts` and `src/components/assignments/AttemptPlayer.tsx`. The server stores the last write it receives and has no version check, and the save route must not change, so the client has to keep the order.

1. **Never two requests in flight for one question.** `leave()` (around `autosave.ts:195-209`) sends a newer value with keepalive while an ordinary save for the same question is still in flight; the two can land in either order. On a leave, send at once only the questions with nothing in flight. A question with a save in flight sends its newer value as soon as that save settles (with keepalive if the page is hidden).
2. **A stale value is never retried over a newer one.** If the older request fails, `settle` (around line 124) puts the old value back, because the newer one is no longer in the queue. Track the newest value sent or queued per question, and drop a failed older send once a newer one has gone out or is waiting.
3. **The leave prompt shows wherever `main` showed it.** `beforeunload` must ask to stay whenever any answer is not yet confirmed stored: waiting, in flight (ordinary or keepalive), failing, or the browser offline. Sending with keepalive does not count as stored. This restores `main`'s rule; the owner did not approve a change to the prompt.
4. **Budget the keepalive sends.** Browsers share one 64 KiB keepalive quota across all in-flight keepalive requests, and the route accepts bodies up to 200,000 bytes. Keep a running total of in-flight keepalive bytes under about 60,000; anything over goes as an ordinary request and stays "not confirmed" for the prompt.
5. **A keepalive that never settles must not hang a submit.** After a freeze or a back-forward cache restore, a send made on leave may never settle. `flush()` must not wait on it for ever: when the page is active again, treat a keepalive that has not settled within a few seconds as failed and send that question's current value again (rule 2 applies).
6. **Bursts and the rate limit.** Read the limit inside `save_attempt_response` and the client's list of final refusals. A save refused for rate must stay queued and retry, never be dropped. Report the threshold and whether a leave with many waiting questions can reach it.

Keep: the 2.5 s pause, save at once on a move, the status states and their order, "Saved" only after every send is confirmed, the count of six changes then a move = 1 save.

Tests first, with fake timers: a leave while an ordinary save is in flight (one request at a time for that question, the newer value follows, a failed older send is not put back); a leave while offline (the prompt shows, the answers stay unsaved and are retried on return); several large answers on leave stay under the keepalive budget; a keepalive that never settles does not hang a submit; a rate-limited save retries.

Report in under 200 words: head sha, what changed, the rate-limit finding, anything you could not verify.

## B7b: fix-up for the broadcast pull request (#734)

Check out the existing branch `perf/live-state-broadcast` (do not branch from `main`). Add one new commit and push without force. Two reviewers and CI found the points below.

1. **A client that hears no broadcast must not sit on a stale screen.** If broadcasts never arrive (new code against a database without the trigger, a send that fails, a delivery outage), a phone reads the room once at `SUBSCRIBED` and then nothing reads it again: `pollWanted()` is false while the socket is live and a room is held (`participantTransport.ts`, around line 740). The host console is the same: `schedulePoll` runs only while the channel is down (`hostTransport.ts`, around line 311). Add a safety net that costs nothing once the pipeline is proven:
   - While the channel is live and **no state broadcast has been heard since this join or rejoin**, read the room on a slow cadence (about 20 seconds; use the existing view read on the phone and the existing session read on the host).
   - The first state broadcast heard on that connection ends the safety reads. Reset on every rejoin. Never run them after the session has ended, after a refusal or after a leave.
   - Count it: safety reads per phone per join when a broadcast arrives within the first cadence (0), and when none ever arrives (one per cadence).
2. **A late join read must not put an older room back.** A broadcast applied straight from the message (pause, resume, count, end) does not bump `readsSent`, so a join or rejoin read that was sent before the write and answered after the broadcast still counts as newest and overwrites it. Count a directly applied message as a read sent, or guard the apply another way, so an older read is dropped. Test: a broadcast arrives while the join read is in flight; the room shown afterwards is the broadcast's.
3. **A failed tally read on the host must not lose the tally.** If the read of `session_item_aggregates` inside the state-change read fails, the aggregate for that move is dropped and nothing retries it (`hostTransport.ts`, around lines 506-526). Remember that the tallies are owed and read them again (once shortly after, and in any case on the next state-change read), then tell `onAggregate` about whatever changed since the last successful read. Test it.
4. **The database tests.** `realtime.send` adds its own `id` key to the stored payload, so tests 26 and 28 of `supabase/tests/database/live_private_channel.test.sql` fail in CI ("the broadcast carries the public state row as written", "the broadcast carries nothing but the public state and its order"). Compare the payload without `id`, and assert separately that the only extra keys are `id` and `version`. Add a client test that a state message carrying an unknown key such as `id` is applied normally. Keep the plan count right.
5. **Nobody but the database may send on the topic.** Add pgTAP assertions that `anon` (with a participant's claim) and `authenticated` cannot insert a `broadcast` row into `realtime.messages` for the session's topic.
6. **Load script.** It checks that broadcasts were heard only with `--host`. If a run without `--host` can know a move happened, check there too; otherwise say so in the report.

Keep everything else as it is: no `postgres_changes` subscription, the end of a session final on the phone, one view read per rejoin in the normal case, aggregates never broadcast, both tables still in the publication.

Report in under 200 words: head sha, what changed, the new counts, anything you could not verify.
