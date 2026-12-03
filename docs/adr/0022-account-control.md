# ADR 0022 — One account page with sections: profile, sign-in and devices, email, data and self-service delete

- **Status:** Proposed, 2026-12-03 (S19: Account control, issue #701). Awaiting the owner's approval of the wording; the decisions themselves are the owner's, made 2026-12-02 and 2026-12-03, and final. Changes the Privacy Policy's "There is no delete button yet" once #708 ships. Changes ADR 0011's "Transferring a workspace is not built" for a founder who deletes their account (§7).
- **Deciders:** product owner (ten decisions of 2026-12-02 and 2026-12-03 below, all final), Claude (the defaults marked "added" below).

## Context

`/account` is one short page (#358): the name, a link to change the password and, for a teacher, a link to the workspace page. Everything else a person might want to do with their own account goes through `support@learnursing.app` or cannot be done at all:

- **No profile beyond a name.** LeaRN does not know which school or program a teacher is from, what kind of program it is, roughly how many students it has, or their time zone. Classes have a time zone (`20260925020000_class_timezone_and_removed`); people do not.
- **The sign-in address cannot be changed.** A teacher who leaves a school, or a student whose school address ends, has to email support.
- **No view of signed-in devices.** Changing the password signs out the other devices; nothing lists them or signs out one.
- **No copy of your data.** The Privacy Policy says to email support for a copy.
- **No choice about optional email.** Reminders and other mail an account did not ask for send with no way to stop them but to ask.
- **No delete button.** The Privacy Policy says: "To delete your account or your data, email support from the address on the account. There is no delete button yet. We will confirm and do it within 30 days." It keeps payment records and the address used for a free trial.
- **A student cannot see or leave their classes** from the account page. Only a teacher removes a student (`Remove from class`).
- **Email and password, a link or a 6-digit code are the only ways in.** Nursing schools run on Google for many staff and students; the roadmap always listed Google sign-in.

The owner compared Socrative, Kahoot, Wayground, Poll Everywhere, Gimkit, Blooket, Mentimeter, Wooclap and Top Hat. All of them offer a settings page with sections; most offer Google sign-in; several let a person delete their own account; few offer two-step sign-in or SSO below a district or campus contract.

Facts in the code that shape the decision:

1. **The account page is the person's own row.** `saveDisplayName` (`src/app/account/actions.ts`) writes `profiles` through the session's own client; RLS and a column grant are the boundary. The demo account is shared, so its name is refused (`readDemoAccount`, `src/lib/auth/demoAccount.ts`).
2. **What a teacher made is the workspace's** (ADR 0011, fact 3). `created_by` is recorded and never compared after the insert. A removed teacher's work stays with the workspace.
3. **A founder cannot leave a workspace with colleagues in it, and a workspace cannot be handed over** (ADR 0011). A workspace whose founder's account is deleted has nobody who can remove; that is an owner step today.
4. **ADR 0021 gives one mailer, an email log and an audit trail.** Every email leaves from the app's mailer and is logged in `private.email_log`; links are built by the app from `auth.admin.generateLink` on the canonical origin; `private.audit_events` is append-only.
5. **Scheduled jobs exist** (ADR 0007, §7.8): a daily job has somewhere to run.
6. **Supabase Auth records sessions** (`auth.sessions`), one row per signed-in device, and can sign out one session, all others or all. A browser cannot read `auth.sessions`.
7. **Billing is on the workspace page** (`/author/workspace`, ADR 0016, ADR 0020), shown to the person who started the workspace.

## Decision

### 1. `/account` becomes a settings page with sections (owner, final)

- **Sections:** Profile, Sign-in and security, Email, Your data, and Workspace for a teacher or Your classes for a student (#702).
- **A side nav on a desktop; the sections stacked at 375px**, each with its own heading. One page, not a page per section.
- **Added: each section is a server-rendered part of `/account`** with its own anchor (`/account#email`), so a link in an email can open the right one. Nothing in the page is decided in the browser.

### 2. Profile (owner, final)

- **A teacher's profile adds:** school or program, program type (ADN, BSN, PN or other), a rough student count, and time zone (#703, `20261208000100_profile_details`).
- **Asked once, after a teacher signs up, and skippable.** Skipping asks nothing again; the same fields are on the Profile section.
- **No job title and no photo.**
- **Added: a student's profile is a name and a time zone.** Nothing else is asked of a student.
- **Added: the rough student count is a range** (for example 1–25, 26–100, 101–300, more than 300), not a number, so nobody guesses an exact one.
- **Added: the time zone defaults to the browser's** and is used where a person's own time is shown. A class keeps its own time zone for its dates.

### 3. Changing the sign-in address (owner, final)

- **The password is typed again** before a change starts. An account with no password signs in again by link or code instead.
- **Confirmed from both addresses.** The change happens only when the link sent to the old address and the link sent to the new one are both opened (#704).
- **The old address is told** when the change is done, with a line to write to support if it was not them.
- **The demo account is refused**, as its name is (fact 1).
- **Added: the links are built by the app** with `generateLink` (`email_change_current` and `email_change_new`) and sent by the app's mailer (ADR 0021), never by GoTrue. Each send is logged.
- **Added: an address that already has an account is refused** with the same words as any other refusal, so the form is no oracle. The existing per-address limits apply.
- **Added: the change signs out the account's other devices** and is an audit event.

### 4. Signed-in devices (owner, final)

- **A person sees their own signed-in devices**: browser and system, rough place where known, when it signed in and when it was last used, with "This device" marked (#705, `20261208000200_own_sessions`).
- **Sign out one device, or all other devices.**
- **Added: the list comes from one `security definer` function** that reads `auth.sessions` for `auth.uid()` only and returns no token. Signing out one device deletes that session's row through a second function that checks it is the caller's.
- **Added: the full IP address is never shown or stored again.** The page shows what the session row already has, reduced to a city or a region where it can be.

### 5. Download your data (owner, final)

- **A teacher gets** their profile and the quizzes, questions and case studies they wrote (#706).
- **A student gets** their classes, their answers and their scores.
- **Nothing another person owns.** No other student's answers, no colleague's quiz, no class roster.
- **Added: a teacher's copy of a quiz is a copy.** The quiz stays with the workspace (fact 2). The questions come in LeaRN's transfer format (`docs/transfer-format.md`), so they can be imported again.
- **Added: one file, a ZIP of JSON and CSV**, built on request and sent as a download, not by email. Limited to a few downloads a day per account.
- **Added: answer keys are in a teacher's export only for questions the teacher wrote.** A student's export shows a key only where the student was already shown it.

### 6. Email preferences (owner, final)

- **Optional email can be switched off**: reminders, tips and anything else the person did not ask for (#707, `20261208000300_email_preferences`).
- **Payment, security and sign-in email always sends**: receipts and billing notices, sign-in links and codes, password resets, address changes, the delete confirmation and its reminders.
- **One-click unsubscribe** in every optional email, with the `List-Unsubscribe` and `List-Unsubscribe-Post` headers.
- **Added: the mailer checks the preference before it sends**, beside the suppression check (ADR 0021), and logs a skipped send as `suppressed` with the reason.
- **Added: the unsubscribe link carries a signed token for one kind of mail**, needs no sign-in, and turns off only that kind.

### 7. Delete your account, for teachers and students (owner, final)

- **Self-service, for both teachers and students** (#708, `20261208000400_account_deletion`).
- **Confirmed by email.** Asking sends a link to the sign-in address; opening it starts a 14-day waiting period.
- **Signing in during the 14 days cancels it**, and says so.
- **A daily job finishes it** after the 14 days (ADR 0007).
- **A founder whose workspace has other teachers must hand the workspace over or delete it first.** This changes ADR 0011's "Transferring a workspace is not built" (fact 3).
- **Every step is an audit event**: asked, confirmed, cancelled, finished.
- **The Privacy Policy is updated** in the same change: the delete button, the 14 days, and what stays.
- **Payment records and the free-trial email record stay**, as the Privacy Policy already says.
- **Added: what goes.** A teacher's profile, sessions, preferences and anything only they could see. A sole teacher's workspace goes with them, as the Privacy Policy describes for a deleted workspace. A student's profile, class memberships, attempts, answers and scores go; reports no longer count them.
- **Added: what stays.** Quizzes a teacher wrote in a workspace with colleagues stay with that workspace (fact 2). Answers given in a live session by display name, with no account, stay with the workspace as they do today. Audit events and email log rows stay, with no address (ADR 0021).
- **Added: hand-over** is a step on the workspace page: the founder picks a colleague, who confirms by email and becomes the founder. It is an audit event. It is built in #708 because delete needs it.
- **Added: a live subscription is cancelled** when a sole teacher's workspace is deleted, at the end of the 14 days, not before. The confirmation email says so.
- **Added: the demo account cannot be deleted.**
- **Added: during the 14 days the account works as normal** apart from a banner, because signing in is what cancels.

### 8. A student sees and leaves their classes (owner, final)

- **Your classes** lists each class a student is in, with its workspace (#709).
- **Leave class** takes them out. The teacher sees them as removed, as if the teacher had removed them.
- **Added: leaving does not delete the student's answers.** They stay with the class's results, as they do after a teacher removes a student. Delete your account is the way to remove them.
- **Added: rejoining needs the class code or invite link again.** Leaving is an audit event.

### 9. Continue with Google (owner, final)

- **Teachers and students can continue with Google** (#710).
- **The same verified address is the same account.** A Google sign-in for an address that already has an account signs in to that account.
- **A Google sign-up goes through the same steps** as any sign-up: the Terms, then a workspace for a teacher or a class for a student.
- **The Supabase Google provider is turned on only when #710 ships**, in each project, by the owner.
- **Microsoft, two-step sign-in and SAML SSO are parked.**
- **Added: Google is trusted only for an address Google marks as verified.** An unverified one is refused with the same words as any failed sign-in.
- **Added: a person with only Google can still add a password** from Sign-in and security, so losing Google does not lose the account.

### 10. Billing stays on the workspace page (owner, final)

- **Billing does not move.** It stays on `/author/workspace` (fact 7).
- **`/account` links to it** for the person who started the workspace. Other teachers and students see no billing link.

### Build order (owner, final)

| Issue | Part                                                                                                    |
| ----- | ------------------------------------------------------------------------------------------------------- |
| #701  | This ADR and the reserved rows in docs/05 §7.2.                                                         |
| #702  | `/account` as a settings page with sections; side nav on a desktop, stacked at 375px.                   |
| #703  | Profile: school or program, program type, student count, time zone (`20261208000100_profile_details`).  |
| #704  | Changing the sign-in address, confirmed from both addresses.                                            |
| #705  | Signed-in devices: list, sign out one or all others (`20261208000200_own_sessions`).                    |
| #706  | Download your data.                                                                                     |
| #707  | Email preferences and one-click unsubscribe (`20261208000300_email_preferences`).                       |
| #708  | Delete your account, 14 days, daily job, hand-over, Privacy Policy (`20261208000400_account_deletion`). |
| #709  | Your classes and Leave class.                                                                           |
| #710  | Continue with Google.                                                                                   |

Added: the four migration names after the timestamps are placeholders; each PR may rename its file but keeps the reserved timestamp and row in docs/05 §7.2.

## Consequences

- **Fewer support emails.** Address changes, copies of data, unsubscribes and deletes no longer need the owner.
- **A deleted account cannot be brought back** after the 14 days. Backups still hold it for 14 days more (Privacy Policy); a restore would bring it back and has to delete it again.
- **A deleted student leaves gaps in a teacher's results.** Reports and question statistics no longer count their answers. This is what the student asked for.
- **Workspace hand-over exists**, but only on the way to deleting an account. A hand-over for any other reason is not in S19.
- **The glossary gains** Sign-in and security, Signed-in devices, Download your data, Email preferences, Delete your account, Hand over workspace, Leave class and Continue with Google, with #702. "Delete" is allowed for an account only; content is still archived.
- **The Privacy Policy changes** with #708: the delete button, the 14 days and what stays. With #707 it names the email preferences; with #710 it names Google as a way to sign in and what LeaRN receives from it (name and address only).
- **More email.** Address changes send three emails; deletion sends a confirmation and a reminder. All count against Resend's daily limit (ADR 0021).
- **Google adds a dependency** on Google's sign-in and on the owner's Google Cloud project, configured in both Supabase projects.
- **Every new action is audited**, through ADR 0021's `private.audit_events`.

## Alternatives considered

- **Delete at once, with no waiting period.** Rejected: a stolen session or a mistaken tap would erase a student's scores or a teacher's workspace for good. Fourteen days with sign-in to cancel costs nothing to a person who meant it.
- **Only a school or teacher deletes a student.** Rejected: a student is an adult with their own account and their own rights over it. The school can still ask, as the Privacy Policy says, and a teacher can still remove a student from a class.
- **Microsoft before Google.** Rejected for now: Google comes up more for nursing programs and students, every competitor checked offers it, and Supabase supports it with no extra service. Microsoft is parked, not refused.
- **Two-step sign-in now.** Rejected for now: no school has asked for it, a lost second step becomes a support case with no owner tooling to recover it, and the signed-in devices list and address-change checks cover the commoner risks. Parked with passkeys (ADR 0021) and SAML SSO.
