# ADR 0020 — Three plans: Individual and Team bought at Checkout, Program sold by the owner and invoiced

- **Status:** Accepted, 2026-12-03 (S17: Plans, issue #658; wording approved by the owner and merged in #671, released 2026-12-03). The decisions themselves are the owner's, made 2026-12-02. Supersedes in part ADR 0016: "flat $39.99 for up to 10 teachers", "no plan changes" and "no promotion codes". Everything else in ADR 0016 stands.
- **Deciders:** product owner (the decisions of 2026-12-02 below, all final), Claude (the defaults marked "added" below).

## Context

ADR 0016 billed every workspace the same way: $39.99 a month, flat, for up to 10 teachers, after a 7-day free trial. One price meant nothing to compare, no plan changes and no codes. It fits neither end of who is buying:

- **One teacher on their own** pays for nine colleagues they do not have. Comparable classroom tools charge one teacher about $36 to $324 a year, so $480 a year is past the top of that range for the person most likely to try LeaRN first.
- **A nursing school** buys for a faculty, not a workspace of ten, and buys by quote, contract and invoice, not by card at Checkout. Comparable tools quote schools rather than publish a price.
- **NCLEX prep is paid per student**, which is the comparison a school's budget holder makes. LeaRN still never charges students; a program price per year has to read as small beside a per-student prep product, and has to be one the owner can negotiate.

Facts in the code that shape the decision:

1. **The cap lives in the database.** `accept_org_invite` refuses an invitation past `member_cap`, 10 today, for every workspace. A plan with a different cap is a change there, not only in the app.
2. **Access is already one answer** (`private.org_has_access`, `public.workspace_access()`, `20261027000000_billing.sql`): an unrevoked, unexpired `access_grants` row (`exempt`, `grandfathered`, `beta`) or a live `workspace_billing` row. A plan needs the same kind of single answer for "which plan, and how many teachers".
3. **Free access the owner hands out is app-side, not Stripe.** Beta passes (`20261028000000_beta_passes.sql`, `scripts/beta-pass.mjs`) are an owner script, a hashed single-use token and an `access_grants` row. ADR 0016 chose this over Stripe promotion codes, for reasons that still hold.
4. **The price is read by lookup key** (`DEFAULT_PRICE_LOOKUP_KEY = "learn_monthly_v1"` in `src/lib/billing/stripeConfig.ts`), and the webhook sync (`src/lib/billing/sync.ts`) stores the subscription's lookup key on `workspace_billing`. A plan can be read from the key without a new Stripe object per workspace.
5. **`learn_monthly_v1` is live** (docs/05 §7.15). Its id and its price must not change under anyone already on it.

## Decision

### The plans (owner, final)

| Plan       | Teachers        | Price                              | Lookup key                     | How it is bought                                                 |
| ---------- | --------------- | ---------------------------------- | ------------------------------ | ---------------------------------------------------------------- |
| Individual | 1               | $14.99 a month                     | `learn_individual_monthly_v1`  | Checkout, 7-day free trial                                       |
| Individual | 1               | $129 a year                        | `learn_individual_annual_v1`   | Checkout, 7-day free trial                                       |
| Individual | 1               | $69 once, for 5 months (semester)  | `learn_individual_semester_v1` | A code from the owner, then Checkout (`mode: payment`), no trial |
| Team       | up to 5         | $39.99 a month                     | `learn_monthly_v1` (existing)  | Checkout, 7-day free trial                                       |
| Team       | up to 5         | $399 a year                        | `learn_team_annual_v1`         | Checkout, 7-day free trial                                       |
| Team       | up to 5         | $199 once, for 5 months (semester) | `learn_team_semester_v1`       | A code from the owner, then Checkout (`mode: payment`), no trial |
| Program    | S up to 15      | $1,800 a year                      | none (invoiced)                | Contract with the owner, invoiced net 30                         |
| Program    | M up to 40      | $3,600 a year                      | none (invoiced)                | Contract with the owner, invoiced net 30                         |
| Program    | L up to 80      | $6,000 a year                      | none (invoiced)                | Contract with the owner, invoiced net 30                         |
| Program    | XL, its own cap | Quoted                             | none (invoiced)                | Contract with the owner, invoiced net 30                         |

- **The existing live price `learn_monthly_v1` becomes Team monthly.** Same id, same $39.99, same key; only its cap changes, from 10 to 5. Nobody already on it is moved, re-priced or removed (caps, below).
- **Students never pay** and never see a plan, a price or a code.
- **The 7-day free trial is unchanged** for Individual and Team, monthly or annual: card at Checkout, converting on its own, one per person and per workspace by `private.trial_uses` (ADR 0016). A semester pass and a Program have no Stripe trial.

### What is shown, and where

- **The site shows Individual and Team only**, on `/pricing`, with "Contact us" for schools going to `support@learnursing.app`. Program prices are never published, anywhere in the product or on the site.
- **The homepage shows no price** (#670); `/pricing` does (#667).
- **Semester passes are never advertised.** They exist only as a code the owner gives in a sales conversation.

### Program

- **Sold by the owner**, who is sales, to nursing schools, banded by teacher count (table above). XL is quoted with its own cap.
- **Annual, invoiced net 30**, paid by US bank transfer, ACH or check, through Stripe Invoicing (#666). The invoice is how money is collected, not how access is decided.
- **Access is an app-side grant.** A Program contract is a `program` grant the owner creates with `scripts/program.mjs`, as beta passes are (fact 3), carrying the band's cap and an end date (#664). A school with several campuses has one grant per workspace with the same contract reference. Paying late does not end it on its own; the owner revokes it.
- **A 30-day free Program trial**, no card, set up by the owner for a school: a `program_trial` grant, one per workspace, that expires 30 days after it is made and is replaced by a contract (#664).

### Semester codes

- **Single use, app-side, not Stripe promotion codes** (#663). A code unlocks one one-time Checkout (`mode: payment`) at the semester price of the plan it was made for, Individual or Team.
- **The result is a `semester` grant** on the buyer's workspace, ending 5 months after payment, with that plan's cap. It does not renew and nothing charges again.
- **The owner issues codes from a script**, `scripts/offer-code.mjs`, as beta passes are; only a hash is stored (`private.offer_codes`). A workspace with a live subscription cannot redeem one.
- **Why not promotion codes**: ADR 0016's reasons stand. A Stripe code box shows to every buyer, and a code that leaks is a discount for anyone. A code the owner makes, stored as a hash, used once and revocable, needs no Stripe coupon.

### Caps, and which one counts

A workspace's teacher cap comes from the first of these that applies:

1. **Program contract**: the band's cap (15, 40, 80, or XL's own).
2. **Program trial**: the cap set with it.
3. **Live subscription** (`trialing`, `active` or `past_due`, `livemode` matching): Individual 1, Team 5, by its lookup key.
4. **Semester grant**: Individual 1, Team 5.
5. **Exempt, grandfathered or beta grant**: 10, the cap they have today.
6. **None of these**: 10, the cap every workspace has today.

- **Nobody is ever removed for being over a cap.** A workspace over its cap keeps every teacher it has and cannot invite more until it is under. Invitations already sent past the cap are refused when accepted, as `accept_org_invite` already does at 10.
- **The cap is read by the database**, beside the access check, by one function, `private.org_plan(org)` (plan, `teacher_cap`, source, end date), that `create_org_invite`, `accept_org_invite` and `workspace_access()` all read (#659). Each lookup key's plan, cadence and cap live in `private.billing_prices`.
- **Added: the cap does not wait for `BILLING_ENFORCED`.** A workspace only has a cap other than 10 when someone bought or was given a plan, so turning nothing on changes nothing for any workspace that exists today. Read-only for a lapsed workspace still waits for enforcement (ADR 0016).

### Plan changes

- **Upgrades are in the app** (#662), by the person who started the workspace: Individual to Team, and monthly to annual. Stripe swaps the subscription's price with proration. Added: a move that both raises the cap and lengthens the interval (Individual monthly to Team annual) is an upgrade; any move that lowers the cap is not.
- **Downgrades are by email to support.** The owner makes them in Stripe; the webhook sync mirrors the result as it mirrors anything else.
- **A semester pass is not changed**, only replaced by a subscription or left to end.

### Discounts (Program only; the owner's playbook)

- The first year is never below 70% of list, in total, whatever is combined.
- **Founding program**: 20% off, locked for 2 years, for the first 10 schools, in exchange for a logo, a quote and a feedback call each term.
- **Multi-year, prepaid**: 10% for 2 years, 15% for 3.
- **Sign by a date**: 5 to 10%.
- **Paid pilot**: one term at 40% of the annual price, all of it credited to year one.
- **Small program**: a set $1,200 a year for 6 to 10 teachers on band S, with no further discount.
- **Consortium**: banded by the schools' combined teacher count.
- **Renewals return to list** unless a lock is in writing. **Quotes expire after 30 days.** **Every deal is logged in Zoho CRM.**
- **Individual and Team are never discounted**, except occasional promotion campaigns the owner runs.

### Billing enforcement stays off

`BILLING_ENFORCED` and `private.billing_config.enforced` stay false (docs/05 §7.15 step 11). Nothing in S17 turns them on; that remains its own step, after #523's sandbox walk and #669's go-live.

### What it supersedes in ADR 0016

- **"Flat $39.99 for up to 10 teachers."** Replaced by the plans above. $39.99 a month is now Team monthly, up to 5. The 10 stays only for exempt, grandfathered and beta workspaces and for a workspace with no plan.
- **"No plan changes."** Upgrades are in the app; downgrades go through support.
- **"No promotion codes."** Still no Stripe promotion codes and still no code box at Checkout; but semester codes now exist, app-side, single use, given by the owner. Beta passes are unchanged.

Unchanged from ADR 0016: the workspace is billed, not the teacher; the person who started the workspace manages billing; one `workspace_billing` row mirrors Stripe by re-fetch; the trial rules; grants; read-only when lapsed; enforcement in the app and the database behind `BILLING_ENFORCED`; sandbox and live.

## Consequences

- **The glossary allows "plan"** (Individual plan, Team plan, Program), "semester pass" and "code" (docs/glossary.md). Copy tests that ban "plan" (`src/lib/billing/billingCopy.test.ts`, `banner.test.ts`) change with the screens that use it (#661, #662).
- **`access_grants` gains kinds** `semester`, `program_trial` and `program`, and columns `plan`, `teacher_cap` and `source_ref` (a Checkout Session id or contract reference, unique, so nothing grants twice) (#659). Exempt, grandfathered and beta grants keep cap 10.
- **Team's cap falls from 10 to 5.** A workspace on `learn_monthly_v1` with more than 5 teachers keeps them all and cannot invite more.
- **Program money arrives late and by hand.** Net 30 by transfer or check means access runs ahead of payment; the owner chases and revokes. A reminder before a grant or semester pass ends is #665.
- **The owner carries Program**: quotes, contracts, the grant script, invoices and the CRM. Nothing in the app quotes or discounts.
- **Fees.** Card fees as ADR 0016 for Checkout. An ACH invoice costs less than a card; a check costs nothing in Stripe but is reconciled by hand.

The parts, in milestone S17 (docs/open-issues.md):

| Issue | Part                                                                                                                          |
| ----- | ----------------------------------------------------------------------------------------------------------------------------- |
| #658  | This ADR, the glossary rows and the S17 section of docs/open-issues.md.                                                       |
| #659  | Plan and teacher cap for every workspace: grant kinds, `private.billing_prices`, `private.org_plan` (`20261203000100_plans`). |
| #660  | Six Stripe prices and a lookup-key map; `learn_monthly_v1` kept as Team monthly.                                              |
| #661  | The plan picker and cap checks at Checkout: Individual or Team, monthly or annual.                                            |
| #662  | Upgrade Individual to Team and monthly to annual, with proration.                                                             |
| #663  | Semester pass through a single-use code, and its one-time Checkout (`20261204000300_offer_codes`).                            |
| #664  | Program trials and contracts, made by `scripts/program.mjs` (`20261204000200_program_grants`).                                |
| #665  | Reminders before a pass, trial or contract ends (`20261205000100_access_reminders`).                                          |
| #666  | Program invoices through Stripe Invoicing, net 30, and the selling runbook.                                                   |
| #667  | The new plans on `/pricing` and in the Terms.                                                                                 |
| #668  | The sales kit: quote template, Program one-pager, accessibility statement.                                                    |
| #669  | S17 go-live checks and the sandbox walk. Enforcement stays off.                                                               |
| #670  | No price on the homepage.                                                                                                     |
