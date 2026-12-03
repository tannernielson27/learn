# Sales kit for Program

Program is LeaRN for nursing schools, sold by the owner and paid for once a year (ADR 0020, owner decisions of 2026-12-02). This folder holds what the owner sends to a school, and the rules the owner prices by. Issue #668.

Every interface word in these files follows `docs/glossary.md`: quiz, question, case study, live session, join code, teacher, class, assignment, practice, report and results, patient record. "Program" is the name of what a school buys; the self-serve product stays a "subscription" in the interface.

## What each file is for

| File                                           | Who reads it                                   | What it is                                                                                                                                                                                                  |
| ---------------------------------------------- | ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`program-one-pager.md`](program-one-pager.md) | A dean or a program director                   | One page in plain language: what LeaRN does for a nursing program, what Program includes, the 30-day trial, student privacy, accessibility and who to write to. It never names a price.                     |
| [`quote-template.md`](quote-template.md)       | The school's contact and its purchasing office | The fill-in quote. Copy it, replace every `[bracketed]` field, delete the discount lines that do not apply, and send it as a PDF. It is the only document that carries a Program price.                     |
| [`accessibility.md`](accessibility.md)         | An accessibility office or a procurement form  | A draft VPAT-style statement against WCAG 2.1 AA, built only from what `docs/audits/` verified. It is a draft until the owner or an accessibility reviewer has reviewed it; do not send it as final before. |
| `README.md` (this file)                        | The owner only                                 | What is here, and the internal pricing rules below. Never send it.                                                                                                                                          |

## Fixed terms, safe to say to a school

- Bands by teacher count: S up to 15 teachers, M up to 40, L up to 80, XL above 80 (quoted).
- Annual term, invoiced, payable net 30 by US bank transfer, ACH or check. Purchase orders are accepted.
- A 30-day free Program trial, with no card asked for. The trial's workspace becomes the paid one, with everything in it.
- Students never pay and are never asked to.
- Contact: support@learnursing.app.
- Prices are never published on the site. A price appears only in a quote, sent to one school.

## INTERNAL: discount rules (never send, never quote, never paste into a document a school sees)

List prices per year: S $1,800, M $3,600, L $6,000, XL quoted.

| Rule               | What it allows                                                                                      |
| ------------------ | --------------------------------------------------------------------------------------------------- |
| Floor              | The first year is never below 70% of the band's list price, whatever discounts are stacked.         |
| Founding program   | 20% off, locked for 2 years, for the first 10 schools only.                                         |
| Multi-year prepaid | 10% off for 2 years paid up front; 15% off for 3 years paid up front.                               |
| Sign-by            | 5% to 10% off for a quote signed by a stated date.                                                  |
| Paid pilot         | One term at 40% of the annual price, credited in full against year one if the school buys the year. |
| Small program      | $1,200 a year for 6 to 10 teachers, on band S.                                                      |
| Quote expiry       | Every quote expires 30 days after it is issued.                                                     |

How to apply them:

- Check the floor last. Add up every discount on the first year and stop at 70% of list. Small program is a set price, not a percentage; it already sits below the floor of band S, so it is the owner's exception to the floor and is not stacked with another discount.
- In the quote, each discount is one line with its name and its amount. Never write the floor, the founding-program count, or the percentages a school did not get.
- Track how many founding-program places are used outside the repo.

## Never committed

- The owner's W-9, taxpayer identification number and any other tax details. Send a W-9 to a school's purchasing office directly when it asks; never add it, or a scan of it, to this repository.
- Bank account and routing numbers, remittance details, signed quotes, purchase orders, invoices, and any school's or contact's real name. They live outside the repo.

## Before sending anything

- `accessibility.md` is a draft. It goes to a school only after the owner or an accessibility reviewer has checked it, and then with the "Draft" line removed.
- The Terms of Service (`/terms`) describe the self-serve subscription: a 7-day free trial with a card, paid monthly, no refunds. A Program quote sets different payment terms. The quote says it governs where they differ; the owner should confirm that wording, or a short order form, before the first quote goes out.
- A workspace today holds up to 10 teachers (ADR 0016). Bands above that rely on ADR 0020's work raising the cap for Program workspaces; check it has shipped before quoting M, L or XL.
