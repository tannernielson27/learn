import { describe, expect, it } from "vitest";
import type { WorkspaceAccess } from "./access";
import {
  BILLING_ASK_FOUNDER,
  BILLING_CONTACT_LABEL,
  BILLING_REFUSAL_MESSAGES,
  CADENCE_LABELS,
  PLAN_NAMES,
  billingConfirmation,
  billingView,
  formatCents,
  overCapMessage,
  planOptionDetail,
  planTeachersLabel,
  cadenceOptionDetail,
  formatBillingDate,
  formatBillingLastDay,
  formatPassEndDate,
  offersCode,
  OFFER_CODE_HINT,
  OFFER_CODE_LABEL,
  OFFER_CODE_SUBMIT,
  OFFER_CODE_SUMMARY,
} from "./billingCopy";
import { BILLING_FIXTURES, BILLING_FIXTURE_NAMES, parseBillingFixture } from "./billingFixtures";

const ON = { configured: true, trialAvailable: true };

function as(access: WorkspaceAccess, canManage: boolean): WorkspaceAccess {
  return { ...access, canManage };
}

describe("formatBillingDate", () => {
  it("reads day, month and year in Mountain time, the date Stripe's pages and emails show", () => {
    expect(formatBillingDate("2026-11-03T15:00:00Z")).toBe("3 November 2026");
    // A trial started at 6:04 pm MST ends at 01:04 UTC a week later: still the 9th in Utah.
    expect(formatBillingDate("2026-11-10T01:04:22Z")).toBe("9 November 2026");
    expect(formatBillingDate("2026-11-10T07:00:00Z")).toBe("10 November 2026");
    // Daylight time: midnight MDT is 06:00 UTC.
    expect(formatBillingDate("2026-07-01T05:59:00Z")).toBe("30 June 2026");
    expect(formatBillingDate("2026-07-01T06:00:00Z")).toBe("1 July 2026");
  });

  it("is null for nothing or for something that is not a date", () => {
    expect(formatBillingDate(null)).toBeNull();
    expect(formatBillingDate("soon")).toBeNull();
  });
});

describe("formatBillingLastDay", () => {
  it("reads the last day a grant counts: the Mountain-time day before the instant it ends", () => {
    // A contract through 31 August ends at midnight MDT, 06:00 UTC on 1 September.
    expect(formatBillingLastDay("2027-09-01T06:00:00Z")).toBe("31 August 2027");
    expect(formatBillingLastDay("2027-09-01T06:00:00.001Z")).toBe("1 September 2027");
    expect(formatBillingLastDay("2028-01-01T07:00:00Z")).toBe("31 December 2027");
    expect(formatBillingLastDay(null)).toBeNull();
    expect(formatBillingLastDay("soon")).toBeNull();
  });
});

describe("billingView", () => {
  it("free access: no price, no button and nothing about where it came from", () => {
    for (const grant of ["exempt", "grandfathered", "beta"] as const) {
      for (const canManage of [true, false]) {
        const view = billingView(
          {
            hasAccess: true,
            canManage,
            plan: "legacy",
            teacherCap: 10,
            state: { kind: "free", grant },
          },
          ON,
        );
        expect(view).toEqual({
          lines: ["This workspace has free access. There is nothing to pay."],
          action: null,
        });
        expect(view.lines.join(" ")).not.toMatch(/beta|grandfather|pass|\$/i);
      }
    }
  });

  it("a Program contract says its last day and teachers, the same for every teacher", () => {
    for (const canManage of [true, false]) {
      for (const configured of [true, false]) {
        expect(
          billingView(as(BILLING_FIXTURES.program.access, canManage), {
            configured,
            trialAvailable: true,
          }),
        ).toEqual({ lines: ["Program, through 31 August 2027, up to 40 teachers."], action: null });
      }
    }
  });

  it("a Program trial says when it ends and its teachers, the same for every teacher", () => {
    for (const canManage of [true, false]) {
      expect(billingView(as(BILLING_FIXTURES["program-trial"].access, canManage), ON)).toEqual({
        lines: ["Program trial, ends 2 January 2027, up to 15 teachers."],
        action: null,
      });
    }
  });

  it("a semester pass says when it ends, in Mountain time, and its plan, with no button", () => {
    expect(billingView(BILLING_FIXTURES.semester.access, ON)).toEqual({
      lines: ["Semester pass, ends 30 April.", "Your plan: Team plan, for up to 5 teachers."],
      action: null,
    });
    // A colleague reads the same, and who manages billing.
    expect(billingView(BILLING_FIXTURES["semester-individual"].access, ON)).toEqual({
      lines: [
        "Semester pass, ends 30 April.",
        "Your plan: Individual plan, for 1 teacher.",
        BILLING_ASK_FOUNDER,
      ],
      action: null,
    });
    const undated = {
      ...BILLING_FIXTURES.semester.access,
      state: { kind: "semester" as const, endsAt: null, teacherCap: 5 },
    };
    expect(billingView(undated, ON).lines[0]).toBe("Semester pass.");
    for (const fixture of [BILLING_FIXTURES.semester, BILLING_FIXTURES["semester-individual"]]) {
      expect(billingView(fixture.access, ON).lines.join(" ")).not.toMatch(
        /\$|\b(org|founder|member|seat|paywall|tier|upgrade|beta|grandfather|code|renew)\b/i,
      );
    }
  });

  it("a Program grant with no end says only its teachers", () => {
    const program = BILLING_FIXTURES.program.access;
    expect(
      billingView({ ...program, state: { kind: "program", endsAt: null, teacherCap: 40 } }, ON),
    ).toEqual({ lines: ["Program, up to 40 teachers."], action: null });
    expect(
      billingView(
        { ...program, state: { kind: "program_trial", endsAt: "soon", teacherCap: 80 } },
        ON,
      ),
    ).toEqual({ lines: ["Program trial, up to 80 teachers."], action: null });
  });

  it("a trial says when it ends, what follows, and the plan", () => {
    expect(billingView(BILLING_FIXTURES.trial.access, ON)).toEqual({
      lines: [
        "Your free trial ends on 3 November 2026.",
        "Then your subscription starts.",
        "Your plan: Team plan, for up to 5 teachers.",
      ],
      action: "portal",
    });
    expect(billingView(BILLING_FIXTURES["trial-cancelled"].access, ON).lines[1]).toBe(
      "Your subscription will not start when it ends.",
    );
  });

  it("a subscription renews on a date, or ends on it once cancelled, and names the plan", () => {
    expect(billingView(BILLING_FIXTURES.active.access, ON)).toEqual({
      lines: [
        "Your subscription renews on 3 December 2026.",
        "Your plan: Team plan, for up to 5 teachers.",
      ],
      action: "portal",
    });
    expect(billingView(BILLING_FIXTURES["active-individual"].access, ON).lines[1]).toBe(
      "Your plan: Individual plan, for 1 teacher.",
    );
    expect(billingView(BILLING_FIXTURES.ending.access, ON).lines[0]).toBe(
      "Your subscription ends on 3 December 2026.",
    );
  });

  it("a subscription on a price with no plan keeps 10 teachers and names no plan", () => {
    const view = billingView(
      {
        hasAccess: true,
        canManage: true,
        plan: null,
        teacherCap: 10,
        state: { kind: "active", periodEndsAt: null, renews: true },
      },
      ON,
    );
    expect(view.lines).toEqual(["Your subscription is active.", "For up to 10 teachers."]);
  });

  it("words a missing date without inventing one", () => {
    expect(
      billingView(
        {
          hasAccess: true,
          canManage: true,
          plan: "team",
          teacherCap: 5,
          state: { kind: "trial", endsAt: null, convertsToPaid: true },
        },
        ON,
      ).lines[0],
    ).toBe("Your free trial has started.");
    expect(
      billingView(
        {
          hasAccess: true,
          canManage: true,
          plan: "team",
          teacherCap: 5,
          state: { kind: "active", periodEndsAt: null, renews: true },
        },
        ON,
      ).lines[0],
    ).toBe("Your subscription is active.");
    expect(
      billingView(
        {
          hasAccess: true,
          canManage: true,
          plan: "team",
          teacherCap: 5,
          state: { kind: "active", periodEndsAt: null, renews: false },
        },
        ON,
      ).lines[0],
    ).toBe("Your subscription will not renew.");
  });

  it("a failed payment asks for the card", () => {
    expect(billingView(BILLING_FIXTURES["payment-failed"].access, ON)).toEqual({
      lines: ["A payment did not go through.", "Update the card to keep your subscription."],
      action: "portal",
    });
  });

  it("no subscription offers a plan with the free trial while one is available, else Subscribe", () => {
    const none = BILLING_FIXTURES["start-trial"].access;
    expect(billingView(none, ON)).toEqual({
      lines: [
        "This workspace does not have a subscription.",
        "Choose a plan. Both start with a 7-day free trial: a card is needed to start, and nothing is charged if you cancel before the trial ends.",
      ],
      action: "trial",
    });
    expect(
      billingView(BILLING_FIXTURES.subscribe.access, { ...ON, trialAvailable: false }),
    ).toEqual({
      lines: ["Your subscription has ended.", "Choose a plan to subscribe."],
      action: "subscribe",
    });
  });

  it("another teacher sees the status and who to ask, never a button", () => {
    for (const name of BILLING_FIXTURE_NAMES) {
      const fixture = BILLING_FIXTURES[name];
      const view = billingView(as(fixture.access, false), fixture);
      expect(view.action).toBeNull();
      // Free access and Program read the same for every teacher: there is nothing to ask for.
      if (!["free", "program", "program_trial"].includes(fixture.access.state.kind)) {
        expect(view.lines.at(-1)).toBe(BILLING_ASK_FOUNDER);
      }
      expect(view.lines.join(" ")).not.toMatch(/Choose a plan|free trial:|Update the card/);
    }
  });

  it("without Stripe set up, says where things stand and offers nothing", () => {
    for (const name of BILLING_FIXTURE_NAMES) {
      const fixture = BILLING_FIXTURES[name];
      const view = billingView(fixture.access, { configured: false, trialAvailable: true });
      expect(view.action).toBeNull();
      expect(view.lines.join(" ")).not.toMatch(/Choose a plan/);
    }
    expect(
      billingView(BILLING_FIXTURES["not-configured"].access, {
        configured: false,
        trialAvailable: true,
      }).lines,
    ).toEqual(["This workspace does not have a subscription."]);
  });

  it("uses none of the words the glossary keeps out of the interface", () => {
    // A semester pass names itself (above); every other state says nothing of passes.
    const all = [
      ...BILLING_FIXTURE_NAMES.filter((name) => !name.startsWith("semester")).flatMap((name) => {
        const fixture = BILLING_FIXTURES[name];
        return [
          ...billingView(fixture.access, fixture).lines,
          ...billingView(as(fixture.access, false), fixture).lines,
        ];
      }),
      ...Object.values(BILLING_REFUSAL_MESSAGES),
      overCapMessage("individual", 3),
      overCapMessage("team", 7),
    ].join(" ");
    expect(all).not.toMatch(
      /\b(org|organization|founder|member|seat|paywall|tier|upgrade|beta|grandfather|pass|semester|10 teachers)\b/i,
    );
  });

  it("never names a plan for free access or for a colleague who cannot change it", () => {
    expect(billingView(BILLING_FIXTURES.free.access, ON).lines.join(" ")).not.toMatch(/plan/i);
  });
});

describe("the plan picker's words", () => {
  it("names the plans as the glossary does, with their teacher limits", () => {
    expect(PLAN_NAMES).toEqual({ individual: "Individual plan", team: "Team plan" });
    expect(planTeachersLabel(1)).toBe("1 teacher");
    expect(planTeachersLabel(5)).toBe("Up to 5 teachers");
    expect(planTeachersLabel(10)).toBe("Up to 10 teachers");
  });

  it("formats cents as dollars, without .00 on a whole amount", () => {
    expect(formatCents(1499)).toBe("$14.99");
    expect(formatCents(12900)).toBe("$129");
    expect(formatCents(5088)).toBe("$50.88");
    expect(formatCents(39900)).toBe("$399");
  });

  it("gives each plan its limit and its price at the chosen cadence", () => {
    expect(planOptionDetail("individual", "year")).toBe("1 teacher. $129 a year.");
    expect(planOptionDetail("individual", "month")).toBe("1 teacher. $14.99 a month.");
    expect(planOptionDetail("team", "year")).toBe("Up to 5 teachers. $399 a year.");
    expect(planOptionDetail("team", "month")).toBe("Up to 5 teachers. $39.99 a month.");
  });

  it("says what paying yearly saves on the chosen plan", () => {
    expect(CADENCE_LABELS).toEqual({ year: "Yearly", month: "Monthly" });
    expect(cadenceOptionDetail("individual", "year")).toBe("$129 a year. You save $50.88 a year.");
    expect(cadenceOptionDetail("team", "year")).toBe("$399 a year. You save $80.88 a year.");
    expect(cadenceOptionDetail("individual", "month")).toBe("$14.99 a month.");
    expect(cadenceOptionDetail("team", "month")).toBe("$39.99 a month.");
  });
});

describe("overCapMessage", () => {
  it("names the count and the plan's limit, and points to a Program", () => {
    expect(overCapMessage("individual", 2)).toBe(
      "This workspace has 2 teachers, counting pending invitations, and the Individual plan is for 1 teacher. Choose the Team plan, or for a school, ask us about a Program.",
    );
    expect(overCapMessage("team", 6)).toBe(
      "This workspace has 6 teachers, counting pending invitations, and the Team plan is for up to 5 teachers. For a school, ask us about a Program.",
    );
    // Too many for Team as well: Team is not suggested.
    expect(overCapMessage("individual", 7)).toBe(
      "This workspace has 7 teachers, counting pending invitations, and the Individual plan is for 1 teacher. For a school, ask us about a Program.",
    );
    expect(BILLING_CONTACT_LABEL).toBe("Contact us");
  });
});

describe("billingConfirmation", () => {
  it("thanks the teacher only for a trial or a subscription the page can see", () => {
    expect(billingConfirmation(BILLING_FIXTURES.trial.access)).toBe(
      "Thank you. Your free trial has started.",
    );
    expect(billingConfirmation(BILLING_FIXTURES.active.access)).toBe(
      "Thank you. Your subscription has started.",
    );
    expect(billingConfirmation(BILLING_FIXTURES["start-trial"].access)).toBeNull();
  });
});

describe("parseBillingFixture", () => {
  it("names a fixture, or falls back to the trial offer", () => {
    expect(parseBillingFixture("active")).toBe("active");
    expect(parseBillingFixture("nope")).toBe("start-trial");
    expect(parseBillingFixture(undefined)).toBe("start-trial");
  });
});

describe("formatPassEndDate", () => {
  it("is the day and month in Mountain time", () => {
    expect(formatPassEndDate("2027-05-01T05:00:00Z")).toBe("30 April");
    expect(formatPassEndDate("2027-05-01T07:00:00Z")).toBe("1 May");
    expect(formatPassEndDate(null)).toBeNull();
    expect(formatPassEndDate("not a date")).toBeNull();
  });
});

describe("offersCode (#663)", () => {
  it("offers Have a code? to the founder with no subscription, or on a semester pass", () => {
    expect(offersCode(BILLING_FIXTURES["start-trial"].access, ON)).toBe(true);
    expect(offersCode(BILLING_FIXTURES.subscribe.access, ON)).toBe(true);
    expect(offersCode(BILLING_FIXTURES.semester.access, ON)).toBe(true);
  });

  it("never during a trial or a subscription, for free access, for a colleague, or without Stripe", () => {
    for (const name of ["trial", "active", "payment-failed", "free", "colleague"] as const) {
      expect(offersCode(BILLING_FIXTURES[name].access, ON)).toBe(false);
    }
    expect(offersCode(BILLING_FIXTURES["semester-individual"].access, ON)).toBe(false);
    expect(offersCode(BILLING_FIXTURES["start-trial"].access, { ...ON, configured: false })).toBe(
      false,
    );
  });

  it("names no price, plan or semester in the disclosure", () => {
    expect([OFFER_CODE_SUMMARY, OFFER_CODE_LABEL, OFFER_CODE_HINT, OFFER_CODE_SUBMIT]).toEqual([
      "Have a code?",
      "Code",
      "Type it as you were given it. It starts with SEM.",
      "Use code",
    ]);
  });

  it("refuses every bad code with one sentence", () => {
    expect(BILLING_REFUSAL_MESSAGES.code_refused).toBe(
      "This code cannot be used. Check it and try again, or ask whoever gave it to you.",
    );
  });

  it("thanks the teacher once the pass shows", () => {
    expect(billingConfirmation(BILLING_FIXTURES.semester.access)).toBe(
      "Thank you. Your semester pass has started.",
    );
  });
});
