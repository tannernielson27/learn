# ADR 0021 — An owner-only People page, and every email sent by the app, logged

- **Status:** Proposed, 2026-12-03 (S18: People and email, issue #683). Awaiting the owner's approval of the wording; the decisions themselves are the owner's, made 2026-12-02, and final. Once S18 ships it replaces the by-hand steps in docs/05 §7.6 (the shared workspace) and the GoTrue templates in §7.7.
- **Deciders:** product owner (seven decisions of 2026-12-02 below, all final), Claude (the defaults marked "added" below).

## Context

The owner runs LeaRN from the Supabase dashboard, the SQL editor, two scripts and their own mailbox. Each of these is something the owner has had to do by hand, or could not do at all:

- **There is no owner screen in the app.** Everything the owner does to a person is a dashboard click or a statement in the SQL editor, with nothing to show who did what, or when.
- **The `admin` role unlocks nothing.** `profiles.role` allows `admin`, and the app and the database treat it as a teacher (`requireAuthor`, `welcomeRoleFor`, `create_org_invite` and the other workspace functions accept `instructor` or `admin`). No page, function or policy gives an admin more than a teacher. It is a workspace role, not the owner.
- **The shared LeaRN workspace is joined by hand** (docs/05 §7.6): Dashboard → Add user with Auto Confirm, then `select private.make_instructor('…')` in the SQL editor (`20260924000000_invite_only_signup.sql`). The new teacher gets no email at all; the owner tells them some other way.
- **Nobody can be removed from the shared workspace.** §7.6 says so: no removal in the app, no written procedure.
- **Beta pass links are emailed by hand.** `scripts/beta-pass.mjs` prints the link once and the owner pastes it into a message (`20261028000000_beta_passes.sql`, §7.15). The Program and semester grants of ADR 0020 (#663, #664) were planned the same way.
- **Two senders.** GoTrue sends the sign-in link and 6-digit code, the class invite's link (`src/lib/auth/inviteLink.ts`) and the password reset, from templates pasted by hand into each Supabase project's dashboard. The app's own Resend mailer (`src/lib/email/**`) sends the welcome email, workspace invitations and assignment reminders. Two sets of templates, two places that can be misconfigured, and the hosted ones are not in the repository or its tests.
- **GoTrue falls back silently.** When a link's `redirectTo` is not on the project's allow-list, GoTrue sends the person to the Site URL instead and says nothing (#304). The app only learns from a confused user.
- **No record of what was sent.** Only reminders leave a row, in `private.email_outbox` (`20260924060000_assignment_reminders.sql`), and it holds no address. Nothing records a sign-in link, an invitation or a welcome, whether it was delivered, or whether it bounced.
- **No bounce or complaint handling.** An address that hard-bounces is mailed again; a complaint is never seen. Both count against the sending domain's reputation at Resend.
- **No audit trail** of role changes, grants, removals or moves.
- **Resend's free plan sends 100 emails a day.** Moving GoTrue's mail onto the app's mailer moves it under that cap too.

Facts in the code that shape the decision:

1. **The app already makes Auth links without GoTrue sending them.** `sendWelcomeEmail` (`src/lib/auth/welcomeEmail.ts`) calls the service role's `auth.admin.generateLink`, which returns a hashed token and sends nothing, builds the link on `canonicalSiteOrigin` and sends it through the app mailer. `/auth/confirm` already verifies a `token_hash`.
2. **The canonical origin is the app's.** `canonicalSiteOrigin` (`src/lib/http/siteOrigin.ts`) never trusts the request's Host, so a link built there cannot be redirected by a forged header, and does not depend on GoTrue's allow-list.
3. **The mailer is one interface** (`Mailer` in `src/lib/email`), with Resend, Mailpit and in-memory implementations, idempotency keys built from what a message is about, and no address or body in any log line (§7.7).
4. **Free access is already one table** (`access_grants`, `20261027000000_billing.sql`), with kinds `exempt`, `grandfathered` and `beta`, and `program`, `program_trial` and `semester` from ADR 0020.
5. **Scheduled jobs exist** (ADR 0007, §7.8): a daily job has somewhere to run.

## Decision

### 1. An owner-only People page (owner, final)

- **`/owner/people`**, a page only platform owners can open. It lists every person with an account: name, address, role, workspace, sign-up date, last sign-in, free access, and their latest email's status.
- **Platform owners are rows in `private.platform_owners`** (`profile_id`, `added_at`, `note`), editable **only from the SQL editor**. No page, function or API adds or removes an owner. Tanner is the first row.
- **It is not the workspace `admin` role.** That role stays what it is (a teacher) and unlocks nothing new. Being an owner and being in a workspace are independent.
- **Added: a non-owner who opens `/owner/**` gets the app's ordinary not-found page**, not "forbidden", so the page does not announce that it exists. The check is server-side, against `private.platform_owners`, through one `security definer` function (`private.is_platform_owner()`); nothing in the browser decides it.
- **Add a person** (#687) replaces `make_instructor` and Dashboard → Add user: the owner types an address and a name and picks the shared LeaRN workspace; the app makes or finds the account, makes it a teacher there with the same refusals as `make_instructor` (never a student's address, never an account that already has its own workspace), and emails them a sign-in link. `private.make_instructor` stays for one release as a fallback, then is dropped.
- **Per-person actions** (#688): remove from the shared workspace (with the same outcome as ADR 0011's Remove: a new, empty workspace of their own, nothing they made lost), move to another workspace, change role between teacher and admin, resend a sign-in link. Each is an audit event (§4).

### 2. All email leaves from the app's mailer (owner, final)

- **One sender**: the app's Resend mailer, as `LeaRN <noreply@learnursing.app>`. Nothing is sent by GoTrue.
- **The sign-in link and 6-digit code, the password reset and the class invite move off GoTrue's templates.** The app gets each token from `auth.admin.generateLink` (`magiclink` for a sign-in link and its code, `recovery` for a reset), which sends nothing, builds the link itself on the canonical origin (fact 2) to `/auth/confirm`, and renders the email from a template in the repository, tested like the others (#686).
- **The allow-list stops mattering for links the app builds**, which ends #304's silent fallback for them. It stays configured, for the fallback below.
- **GoTrue's templates are kept for one release as a fallback**, then removed from both projects' dashboards and from §7.7.
- **Added: a sign-in link is only generated for an address that has an account.** `generateLink` would otherwise make one, and `signInWithOtp` today runs with `shouldCreateUser: false` for exactly this reason. The app checks first and answers the same way either way, so the form is still no oracle. A class invite may make the account, as it does today.
- **Added: the existing per-address and deployment-wide limits** (`signInRateLimit`, `signInCodeLimit`, `welcomeLimit`) apply before any token is made, as `sendWelcomeEmail` already does.

### 3. Every send is logged; bounces and complaints suppress (owner, final)

- **`private.email_log`**: one row per send, with the Resend message id, a `kind` (sign-in, reset, class invite, welcome, workspace invitation, reminder, free access, digest, …), the recipient's profile id where there is one, the recipient address, the time, and a `status` of `sent`, `delivered`, `delayed`, `bounced`, `complained`, `failed` or `suppressed` (#684).
- **Recipient addresses are kept 180 days, then blanked.** The row stays, so counts and statuses survive.
- **A Resend webhook updates the status** (#685), at a route that verifies Resend's signature before it reads anything.
- **A hard bounce or a complaint adds the address to `private.email_suppressions`.** Every later send to it is refused before Resend is called and logged as `suppressed`.
- **Added: the log never holds a message body, a link or a token.** The mailer's rule that no log line carries an address (§7.7) still holds for application logs and Sentry; `email_log` is a private table only the service role and the owner page read.
- **Added: the webhook route** refuses a signature older than 5 minutes, treats each event id once, and only moves a status forward (`delivered` never returns to `sent`; `bounced` and `complained` are final), because webhooks arrive late, twice and out of order, as Stripe's do (ADR 0016).
- **Added: blanking runs in the daily scheduled job** (ADR 0007), not on read.
- **Added: the owner can lift a suppression** from the People page, as an audit event, for an address that was fixed. Nothing lifts one on its own.

### 4. An append-only audit trail (owner, final)

- **`private.audit_events`**, append-only: every owner action on the People page, every workspace removal and move, every role change and every grant given or revoked, whoever made it (#688).
- **Added: a row holds** the time, the actor's profile id (null for a script or a job, with its name in `source`), the action, the target's ids, and a small `detail` JSON of what changed. No address, no token.
- **Added: append-only is enforced by the database**: no role is granted `update` or `delete`, and a trigger refuses both. Rows are kept indefinitely.
- **Added: the existing workspace functions write their own events** (`remove_org_member`, `accept_org_invite` when it moves a teacher), so a change made outside the owner page is still recorded.

### 5. Owner actions need a recent sign-in (owner, final)

- **Every owner action needs a sign-in within the last 15 minutes.** Reading the page does not. An older session is asked to sign in again, by link or code, and comes back to the page.
- **Passkeys later**, not in S18.
- **Added: "sign-in" is the session's own authentication time** (the access token's `amr` timestamp), checked on the server for each action, not the account's `last_sign_in_at`, which another device could have refreshed.

### 6. A daily owner digest (owner, final)

- **One email a day to each platform owner**: new sign-ups, bounces and complaints, and free access ending within 14 days. **None on a day with nothing to report.**
- **Added: it runs in the daily scheduled job** and is itself logged in `email_log` with kind `digest`. It lists counts and names with a link to the People page, never a sign-in link.
- **Added: it also gives the day's send count against the Resend plan's daily limit**, so the owner sees the 100 a day coming before mail is refused.

### 7. Free access is given and revoked on the People page (owner, final)

- **Beta, grandfathered and program access** are given and revoked from a person's row on the People page, and the person is emailed (#689). A beta pass's link is emailed by the app, not pasted by the owner.
- **`scripts/beta-pass.mjs` stays** as the fallback.
- **#664's owner side moves onto the page**: a Program grant (band, cap, contract reference, end date) is made there rather than only through `scripts/program.mjs`; the script stays as a fallback in the same way. The grant model is ADR 0020's and does not change.
- **Added: each give and revoke is an audit event**, and revoking emails nothing by default; the owner may tick "Tell them".

### Build order (owner, final)

| Issue | Part                                                                                                                        |
| ----- | --------------------------------------------------------------------------------------------------------------------------- |
| #683  | This ADR and the reserved rows in docs/05 §7.2.                                                                             |
| #684  | `private.email_log`, `private.email_suppressions` and the mailer writing to them (`20261207000100_email_log`).              |
| #685  | The signed Resend webhook, statuses and `private.email_suppressions`.                                                       |
| #686  | One sender: sign-in link and code, password reset and class invite through the app mailer.                                  |
| #687  | The owner page, `private.platform_owners` and Add a person, replacing `make_instructor` (`20261207000200_platform_owners`). |
| #688  | Per-person actions, `private.audit_events` and the daily digest (`20261207000300_audit_events`).                            |
| #689  | Free access on the People page, with an email (`20261207000400_owner_grants`).                                              |

Added: `private.email_suppressions` is made with `private.email_log` in `20261207000100_email_log` (#684), so #685 needs no migration of its own; the four rows reserved in docs/05 §7.2 are the ones known today.

## Consequences

- **One place for every email**, in the repository, tested, and on the canonical origin. Supabase's email templates and its SMTP settings stop mattering once the fallback release has passed; the allow-list stays for the fallback and for nothing else.
- **All Auth mail now counts against Resend's 100 a day.** A morning of sign-ins plus reminders can reach it. The digest shows the count; moving to a paid Resend plan is the owner's call when it nears the cap. Until then, a send Resend refuses is logged as `failed`, and sign-in still has the password and the code.
- **The app holds recipient addresses for 180 days** in `email_log`. The privacy notice says so before #684 ships.
- **The shared workspace has a removal procedure**, on the page, and §7.6's "write it down the first time" is replaced by it.
- **The owner page is an attack surface with reach over every account.** It is gated by a table only the SQL editor writes, a server-side check on every request, a recent sign-in for every action, and an audit row for every change.
- **The `admin` role still means teacher.** Nothing in this ADR changes what it unlocks.
- **The glossary gains the owner page's words** (People, Add a person, Free access, Remove from workspace) with #687. They are owner-only and never shown to a teacher or a student.
- **#304's allow-list fallback** no longer affects links the app builds.

## Alternatives considered

- **Keep GoTrue's templates for Auth mail.** Rejected: two senders, templates outside the repository and its tests, pasted by hand per project and per environment, and links that GoTrue silently redirects to the Site URL when the allow-list misses (#304). The app already builds one Auth link itself (fact 1); doing it for all of them costs little.
- **Supabase dashboard only.** Rejected: it has Add user and the SQL editor, but nothing about workspaces, roles or free access as LeaRN defines them; no email to the person added; no audit trail; and it needs the owner in the dashboard of the right project for every change.
- **A third-party admin tool** (a hosted back-office builder over the database). Rejected: it would need the service role key or a database password outside the app, every rule the app enforces (refusing a student's address, ADR 0011's removal outcome, grant kinds) re-implemented in the tool, and email still sent from somewhere else.
