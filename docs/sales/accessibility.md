# LeaRN accessibility statement (WCAG 2.1 AA)

**DRAFT: not for release until reviewed by the owner or an accessibility reviewer.** Every row below comes from what `docs/audits/` verified. Anything an audit did not check is marked "Not evaluated", whatever we expect the answer to be.

| Product     | LeaRN, at learnursing.app                                        |
| ----------- | ---------------------------------------------------------------- |
| Report date | [Date of review]                                                 |
| Standard    | Web Content Accessibility Guidelines (WCAG) 2.1, Levels A and AA |
| Format      | Modelled on the VPAT 2.x WCAG table; not a completed VPAT        |
| Evidence    | `docs/audits/S3-a11y-perf.md` (issue #42, 2026-09-12)            |
| Contact     | support@learnursing.app                                          |

## How it was evaluated

The one accessibility audit so far (Sprint 3, issue #42) ran on a local production build in Chromium, driven by Playwright:

- **Keyboard:** every one of the 14 question types, the six-step case study and the Trend view completed with Tab, Shift+Tab, Enter, Space, arrows and Escape only, at 1280x800, with the phone patient record sheet at 375x812. Focus visibility was checked at every stop.
- **Screen reader, approximated:** the accessibility tree (`ariaSnapshot`) of each case study step, every change inside live regions, and where focus went after each action. No real screen reader (NVDA, VoiceOver) was run; that is issue #61, still open.
- **Reduced motion:** checked under `prefers-reduced-motion: reduce`.
- **Automated:** axe runs in CI and reported no serious or critical violations on the audited routes.

**Scope.** The audit covered the question player: the 14 question types, the case study with its patient record, and the Trend view. It did not cover the teacher's pages (library, quiz and question editors, live session, reports, workspace, Billing), the student's pages outside the player (join, classes, assignments, practice, review, results), sign-in, or the public site. It did not test Firefox or Safari, the 768-1023 px layout, the native select picker, dark-theme focus ring contrast, real devices, or single questions at phone width.

Several findings were fixed after the audit (issues #58, #59 and #60, merged in #166 to #168). They have not been re-audited, so the rows they touch stay "Partially supports" until they are.

## Terms

- **Supports:** the audit verified the criterion within the scope above and found no unfixed failure.
- **Partially supports:** the audit verified part of the criterion, or found failures that are filed or fixed but not re-verified.
- **Not evaluated:** no audit checked it. This is not a claim that it fails.

## Level A

| Criterion                              | Conformance        | Remarks                                                                                                                                                                                                                                        |
| -------------------------------------- | ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1.1.1 Non-text Content                 | Not evaluated      |                                                                                                                                                                                                                                                |
| 1.2.1 Audio-only and Video-only        | Not evaluated      |                                                                                                                                                                                                                                                |
| 1.2.2 Captions (Prerecorded)           | Not evaluated      |                                                                                                                                                                                                                                                |
| 1.2.3 Audio Description or Media Alt.  | Not evaluated      |                                                                                                                                                                                                                                                |
| 1.3.1 Info and Relationships           | Partially supports | Matrix questions are tables with row and column headers; feedback panels, review list and results gained headings in #42. Smaller naming findings (#60) were fixed later and not re-audited.                                                   |
| 1.3.2 Meaningful Sequence              | Not evaluated      |                                                                                                                                                                                                                                                |
| 1.3.3 Sensory Characteristics          | Not evaluated      |                                                                                                                                                                                                                                                |
| 1.4.1 Use of Color                     | Not evaluated      |                                                                                                                                                                                                                                                |
| 1.4.2 Audio Control                    | Not evaluated      |                                                                                                                                                                                                                                                |
| 2.1.1 Keyboard                         | Supports           | All 14 question types, the six-step case study and the Trend view completed with the keyboard alone (S3 audit, Keyboard). Question player only.                                                                                                |
| 2.1.2 No Keyboard Trap                 | Supports           | No trap found in the audited flows. The phone patient record sheet is a modal dialog that holds focus on purpose: it held focus over 25 Tab and 6 Shift+Tab presses, and Escape or Close return focus to the "Patient record" chip (S3 audit). |
| 2.1.4 Character Key Shortcuts          | Not evaluated      |                                                                                                                                                                                                                                                |
| 2.2.1 Timing Adjustable                | Not evaluated      | Live sessions can run on a timer; not audited.                                                                                                                                                                                                 |
| 2.2.2 Pause, Stop, Hide                | Not evaluated      |                                                                                                                                                                                                                                                |
| 2.3.1 Three Flashes or Below Threshold | Not evaluated      |                                                                                                                                                                                                                                                |
| 2.4.1 Bypass Blocks                    | Not evaluated      |                                                                                                                                                                                                                                                |
| 2.4.2 Page Titled                      | Not evaluated      |                                                                                                                                                                                                                                                |
| 2.4.3 Focus Order                      | Partially supports | Focus lost after Submit, Next step, Back and Results was fixed in #42. A bowtie slot could keep focus while empty (#58), fixed later and not re-audited.                                                                                       |
| 2.4.4 Link Purpose (In Context)        | Not evaluated      |                                                                                                                                                                                                                                                |
| 2.5.1 Pointer Gestures                 | Not evaluated      | Drag-and-drop questions can also be answered by keyboard (S3 audit); single-pointer use was not checked.                                                                                                                                       |
| 2.5.2 Pointer Cancellation             | Not evaluated      |                                                                                                                                                                                                                                                |
| 2.5.3 Label in Name                    | Not evaluated      |                                                                                                                                                                                                                                                |
| 2.5.4 Motion Actuation                 | Not evaluated      |                                                                                                                                                                                                                                                |
| 3.1.1 Language of Page                 | Not evaluated      |                                                                                                                                                                                                                                                |
| 3.2.1 On Focus                         | Not evaluated      |                                                                                                                                                                                                                                                |
| 3.2.2 On Input                         | Not evaluated      |                                                                                                                                                                                                                                                |
| 3.3.1 Error Identification             | Not evaluated      |                                                                                                                                                                                                                                                |
| 3.3.2 Labels or Instructions           | Not evaluated      |                                                                                                                                                                                                                                                |
| 4.1.1 Parsing                          | Not evaluated      |                                                                                                                                                                                                                                                |
| 4.1.2 Name, Role, Value                | Partially supports | Controls were given names in the accessibility tree; highlight and matrix names fixed in #42. A disabled Submit could not say why (#59) and smaller naming findings (#60), fixed later and not re-audited. No real screen reader run (#61).    |

## Level AA

| Criterion                                 | Conformance        | Remarks                                                                                                                                                                                     |
| ----------------------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1.2.4 Captions (Live)                     | Not evaluated      |                                                                                                                                                                                             |
| 1.2.5 Audio Description (Prerecorded)     | Not evaluated      |                                                                                                                                                                                             |
| 1.3.4 Orientation                         | Not evaluated      |                                                                                                                                                                                             |
| 1.3.5 Identify Input Purpose              | Not evaluated      |                                                                                                                                                                                             |
| 1.4.3 Contrast (Minimum)                  | Not evaluated      | Automated axe checks in CI report no serious or critical violations on the audited routes; no manual contrast check has been done.                                                          |
| 1.4.4 Resize Text                         | Not evaluated      |                                                                                                                                                                                             |
| 1.4.5 Images of Text                      | Not evaluated      |                                                                                                                                                                                             |
| 1.4.10 Reflow                             | Not evaluated      | The phone patient record sheet was used at 375 px wide; reflow at 320 px and single questions at phone width were not checked.                                                              |
| 1.4.11 Non-text Contrast                  | Not evaluated      | Dark-theme focus ring contrast is listed as not tested.                                                                                                                                     |
| 1.4.12 Text Spacing                       | Not evaluated      |                                                                                                                                                                                             |
| 1.4.13 Content on Hover or Focus          | Not evaluated      |                                                                                                                                                                                             |
| 2.4.5 Multiple Ways                       | Not evaluated      |                                                                                                                                                                                             |
| 2.4.6 Headings and Labels                 | Not evaluated      | Headings were added to the feedback panels, review list and results in #42, but headings and labels were not evaluated across pages.                                                        |
| 2.4.7 Focus Visible                       | Supports           | Focus visibility was checked on the focused element at every keyboard stop; every focused control shows a ring. Clipped rings were fixed in #42 (S3 audit, Keyboard). Question player only. |
| 3.1.2 Language of Parts                   | Not evaluated      |                                                                                                                                                                                             |
| 3.2.3 Consistent Navigation               | Not evaluated      |                                                                                                                                                                                             |
| 3.2.4 Consistent Identification           | Not evaluated      |                                                                                                                                                                                             |
| 3.3.3 Error Suggestion                    | Not evaluated      |                                                                                                                                                                                             |
| 3.3.4 Error Prevention (Legal, Financial) | Not evaluated      |                                                                                                                                                                                             |
| 4.1.3 Status Messages                     | Partially supports | Submit results, step changes and ordered-response moves are now given to assistive technology (focus to the score panel, announced moves). Not confirmed with a real screen reader (#61).   |

## Beyond Level AA

- **Reduced motion (related to 2.3.3 Animation from Interactions, Level AAA):** verified. Under `prefers-reduced-motion: reduce` every transform is the identity and only an 80 ms opacity fade remains (S3 audit).

## What would change this statement

- A real NVDA and VoiceOver run of the case study (#61).
- A re-audit of #58, #59 and #60.
- An audit of the teacher's pages, the student's pages outside the question player, sign-in and the public site, in Firefox and Safari as well as Chromium, and at 320 px.

To report a barrier, email support@learnursing.app.
