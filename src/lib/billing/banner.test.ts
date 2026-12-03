import { describe, expect, it } from "vitest";
import type { WorkspaceAccess } from "./access";
import { BILLING_BANNER_LINK, billingBanner, mountainDaysUntil } from "./banner";

// 3 November 2026, 10:00 in Mountain time (MST, UTC-7: daylight time ended on 1 November).
const NOW = new Date("2026-11-03T17:00:00Z");

const founder = (state: WorkspaceAccess["state"], hasAccess = true): WorkspaceAccess => ({
  hasAccess,
  canManage: true,
  plan: null,
  teacherCap: 10,
  state,
});
const colleague = (state: WorkspaceAccess["state"], hasAccess = true): WorkspaceAccess => ({
  hasAccess,
  canManage: false,
  plan: null,
  teacherCap: 10,
  state,
});
const trial = (endsAt: string | null, convertsToPaid = true) =>
  ({ kind: "trial", endsAt, convertsToPaid }) as const;
const ending = (periodEndsAt: string | null) =>
  ({ kind: "active", periodEndsAt, renews: false }) as const;

const base = { now: NOW, configured: true, enforced: true, hadGrant: false };

describe("mountainDaysUntil", () => {
  it("counts calendar days in Mountain time, not 24-hour spans", () => {
    // 23:30 on 3 November in Denver is 06:30 UTC on 4 November: still today there.
    expect(mountainDaysUntil(new Date("2026-11-04T06:30:00Z"), NOW)).toBe(0);
    // 00:30 on 4 November in Denver.
    expect(mountainDaysUntil(new Date("2026-11-04T07:30:00Z"), NOW)).toBe(1);
    expect(mountainDaysUntil(new Date("2026-11-02T17:00:00Z"), NOW)).toBe(-1);
  });

  it("counts across the change from daylight time", () => {
    const before = new Date("2026-10-31T17:00:00Z"); // 11:00 MDT, 31 October
    expect(mountainDaysUntil(new Date("2026-11-03T17:00:00Z"), before)).toBe(3);
  });
});

describe("billingBanner: nothing to say", () => {
  it("is null without billing state", () => {
    expect(billingBanner(null, base)).toBeNull();
  });

  it("is null when Stripe is not set up here, whatever the state", () => {
    const off = { ...base, configured: false };
    expect(billingBanner(founder(trial("2026-11-04T17:00:00Z")), off)).toBeNull();
    expect(billingBanner(founder({ kind: "payment_failed", periodEndsAt: null }), off)).toBeNull();
    expect(
      billingBanner(founder({ kind: "none", status: null }, false), { ...off, hadGrant: true }),
    ).toBeNull();
  });

  it.each(["exempt", "grandfathered", "beta"] as const)("is null on a %s grant", (grant) => {
    expect(billingBanner(founder({ kind: "free", grant }), base)).toBeNull();
  });

  it("is null on a Program contract, whatever its end: the owner renews it by email (#665)", () => {
    for (const endsAt of ["2026-11-04T17:00:00Z", null]) {
      const state = { kind: "program", endsAt, teacherCap: 40 } as const;
      expect(billingBanner(founder(state), base)).toBeNull();
      expect(billingBanner(colleague(state), base)).toBeNull();
    }
  });

  it.each(["semester", "program_trial"] as const)(
    "is null on a %s grant with more than 7 days left, no end, or one already past",
    (kind) => {
      // 11 November in Denver is 8 days away.
      for (const endsAt of ["2026-11-11T17:00:00Z", null, "2026-11-03T16:59:00Z", "soon"]) {
        const state = { kind, endsAt, teacherCap: 5 };
        expect(billingBanner(founder(state), base)).toBeNull();
        expect(billingBanner(colleague(state), base)).toBeNull();
      }
    },
  );

  it("is null for a subscription that renews", () => {
    const renews = { kind: "active", periodEndsAt: "2026-11-04T17:00:00Z", renews: true } as const;
    expect(billingBanner(founder(renews), base)).toBeNull();
  });

  it("is null for a trial with more than 3 days left", () => {
    // 7 November in Denver is 4 days away.
    expect(billingBanner(founder(trial("2026-11-07T17:00:00Z")), base)).toBeNull();
  });

  it("is null for a trial with no end date, or one already past", () => {
    expect(billingBanner(founder(trial(null)), base)).toBeNull();
    expect(billingBanner(founder(trial("2026-11-03T16:00:00Z")), base)).toBeNull();
  });

  it("is null for a workspace with no access while billing is not enforced", () => {
    const unenforced = { ...base, enforced: false };
    expect(billingBanner(founder({ kind: "none", status: null }, false), unenforced)).toBeNull();
    expect(
      billingBanner(founder({ kind: "none", status: "canceled" }, false), unenforced),
    ).toBeNull();
  });
});

describe("billingBanner: the workspace has never had a subscription", () => {
  const never = { kind: "none", status: null } as const;

  it("tells the founder it is read-only and offers a free trial or a subscription", () => {
    expect(billingBanner(founder(never, false), base)).toEqual({
      kind: "not_subscribed",
      message: "Your workspace is read-only until it has a subscription.",
      link: BILLING_BANNER_LINK.start,
      note: null,
    });
  });

  it("tells another teacher who manages billing, with no link", () => {
    expect(billingBanner(colleague(never, false), base)).toEqual({
      kind: "not_subscribed",
      message: "Your workspace is read-only until it has a subscription.",
      link: null,
      note: "The person who started your workspace manages billing.",
    });
  });

  it("is null while the workspace still has access some other way", () => {
    expect(billingBanner(founder(never, true), base)).toBeNull();
  });
});

describe("billingBanner: the subscription has ended", () => {
  it.each(["canceled", "unpaid", "paused", "incomplete_expired"])(
    "tells the founder after %s, and offers to subscribe",
    (status) => {
      expect(billingBanner(founder({ kind: "none", status }, false), base)).toEqual({
        kind: "subscription_ended",
        message: "Your subscription has ended.",
        link: BILLING_BANNER_LINK.subscribe,
        note: "Your workspace is read-only until you subscribe again.",
      });
    },
  );

  it("tells another teacher who manages billing, with no link", () => {
    expect(billingBanner(colleague({ kind: "none", status: "canceled" }, false), base)).toEqual({
      kind: "subscription_ended",
      message: "Your subscription has ended.",
      link: null,
      note: "The person who started your workspace manages billing.",
    });
  });

  it("says free access ended instead when the workspace had it", () => {
    expect(
      billingBanner(founder({ kind: "none", status: "canceled" }, false), {
        ...base,
        hadGrant: true,
      })?.kind,
    ).toBe("access_ended");
  });
});

describe("billingBanner: the free trial ends soon", () => {
  it.each([
    ["today", "2026-11-04T06:59:00Z", "3 November 2026"],
    ["tomorrow", "2026-11-04T17:00:00Z", "4 November 2026"],
    ["in 3 days, the last minute of that day", "2026-11-07T06:59:00Z", "6 November 2026"],
  ])("tells the founder when it ends %s", (_, endsAt, date) => {
    expect(billingBanner(founder(trial(endsAt)), base)).toEqual({
      kind: "trial_ending",
      message: `Your free trial ends on ${date}.`,
      link: BILLING_BANNER_LINK.manage,
      note: null,
    });
  });

  it("says nothing at the first minute of the fourth day", () => {
    // 00:00 on 7 November in Denver.
    expect(billingBanner(founder(trial("2026-11-07T07:00:00Z")), base)).toBeNull();
  });

  it("also tells a founder whose trial will not turn into a subscription", () => {
    expect(billingBanner(founder(trial("2026-11-05T17:00:00Z", false)), base)?.message).toBe(
      "Your free trial ends on 5 November 2026.",
    );
  });

  it("tells another teacher who manages billing, with no link", () => {
    expect(billingBanner(colleague(trial("2026-11-05T17:00:00Z")), base)).toEqual({
      kind: "trial_ending",
      message: "Your free trial ends on 5 November 2026.",
      link: null,
      note: "The person who started your workspace manages billing.",
    });
  });
});

describe("billingBanner: a payment did not go through", () => {
  it("asks the founder to update the card, whatever the date", () => {
    expect(
      billingBanner(
        founder({ kind: "payment_failed", periodEndsAt: "2026-12-03T17:00:00Z" }),
        base,
      ),
    ).toEqual({
      kind: "payment_failed",
      message: "Your last payment did not go through.",
      link: BILLING_BANNER_LINK.manage,
      note: "Update the card to keep your subscription.",
    });
  });

  it("tells another teacher who manages billing", () => {
    expect(billingBanner(colleague({ kind: "payment_failed", periodEndsAt: null }), base)).toEqual({
      kind: "payment_failed",
      message: "Your last payment did not go through.",
      link: null,
      note: "The person who started your workspace manages billing.",
    });
  });
});

describe("billingBanner: the subscription ends soon", () => {
  it.each([
    ["today", "2026-11-04T06:59:00Z", "3 November 2026"],
    ["in 7 days, the last minute of that day", "2026-11-11T06:59:00Z", "10 November 2026"],
  ])("tells the founder when it ends %s", (_, end, date) => {
    expect(billingBanner(founder(ending(end)), base)).toEqual({
      kind: "subscription_ending",
      message: `Your subscription ends on ${date}.`,
      link: BILLING_BANNER_LINK.manage,
      note: null,
    });
  });

  it("says nothing at the first minute of the eighth day", () => {
    expect(billingBanner(founder(ending("2026-11-11T07:00:00Z")), base)).toBeNull();
  });

  it("says nothing with no end date, or one already past", () => {
    expect(billingBanner(founder(ending(null)), base)).toBeNull();
    expect(billingBanner(founder(ending("2026-11-03T16:59:00Z")), base)).toBeNull();
  });

  it("tells another teacher who manages billing", () => {
    expect(billingBanner(colleague(ending("2026-11-05T17:00:00Z")), base)?.note).toBe(
      "The person who started your workspace manages billing.",
    );
  });
});

describe("billingBanner: free access has ended", () => {
  const ended = { ...base, hadGrant: true };

  it("offers the founder a free trial or a subscription", () => {
    expect(billingBanner(founder({ kind: "none", status: null }, false), ended)).toEqual({
      kind: "access_ended",
      message: "Your free access has ended.",
      link: BILLING_BANNER_LINK.start,
      note: null,
    });
  });

  it("also after a subscription that has since ended", () => {
    expect(billingBanner(founder({ kind: "none", status: "canceled" }, false), ended)?.kind).toBe(
      "access_ended",
    );
  });

  it("tells another teacher who manages billing", () => {
    expect(billingBanner(colleague({ kind: "none", status: null }, false), ended)).toEqual({
      kind: "access_ended",
      message: "Your free access has ended.",
      link: null,
      note: "The person who started your workspace manages billing.",
    });
  });

  it("is null while the workspace still has access some other way", () => {
    expect(billingBanner(founder({ kind: "none", status: null }, true), ended)).toBeNull();
  });
});

describe("billingBanner: a semester pass or a Program trial ends soon (#665)", () => {
  const pass = (endsAt: string) => ({ kind: "semester", endsAt, teacherCap: 5 }) as const;
  const programTrial = (endsAt: string) =>
    ({ kind: "program_trial", endsAt, teacherCap: 15 }) as const;

  it("counts down the last 7 days for the founder, with the way to subscribe", () => {
    expect(billingBanner(founder(pass("2026-11-06T17:00:00Z")), base)).toEqual({
      kind: "semester_ending",
      message: "Your semester pass ends in 3 days.",
      link: BILLING_BANNER_LINK.subscribe,
      note: null,
    });
    expect(billingBanner(founder(pass("2026-11-10T17:00:00Z")), base)?.message).toBe(
      "Your semester pass ends in 7 days.",
    );
    expect(billingBanner(founder(pass("2026-11-04T17:00:00Z")), base)?.message).toBe(
      "Your semester pass ends tomorrow.",
    );
    // 23:30 tonight in Denver.
    expect(billingBanner(founder(pass("2026-11-04T06:30:00Z")), base)?.message).toBe(
      "Your semester pass ends today.",
    );
  });

  it("offers a Program trial's founder a way to write to us", () => {
    expect(billingBanner(founder(programTrial("2026-11-06T17:00:00Z")), base)).toEqual({
      kind: "program_trial_ending",
      message: "Your Program trial ends in 3 days.",
      link: { href: "mailto:support@learnursing.app", label: "Contact us" },
      note: null,
    });
    expect(BILLING_BANNER_LINK.contact).toEqual({
      href: "mailto:support@learnursing.app",
      label: "Contact us",
    });
  });

  it("tells another teacher the same, without the action", () => {
    expect(billingBanner(colleague(pass("2026-11-06T17:00:00Z")), base)).toEqual({
      kind: "semester_ending",
      message: "Your semester pass ends in 3 days.",
      link: null,
      note: null,
    });
    expect(billingBanner(colleague(programTrial("2026-11-04T17:00:00Z")), base)).toEqual({
      kind: "program_trial_ending",
      message: "Your Program trial ends tomorrow.",
      link: null,
      note: null,
    });
  });

  it("is said whether or not Stripe is set up here: neither was bought through it", () => {
    const off = { ...base, configured: false, enforced: false };
    expect(billingBanner(founder(programTrial("2026-11-06T17:00:00Z")), off)?.kind).toBe(
      "program_trial_ending",
    );
    expect(billingBanner(colleague(pass("2026-11-06T17:00:00Z")), off)?.kind).toBe(
      "semester_ending",
    );
  });

  it("never names a price, a plan or who started the workspace", () => {
    const words = JSON.stringify([
      billingBanner(founder(pass("2026-11-06T17:00:00Z")), base),
      billingBanner(colleague(programTrial("2026-11-06T17:00:00Z")), base),
    ]);
    expect(words).not.toMatch(
      /\$|\b(org|organi[sz]ation|founder|member|seat|paywall|beta|plan|upgrade|code)\b/i,
    );
  });
});

describe("billingBanner: wording", () => {
  it("never uses the words the glossary rules out, and the links go to Billing", () => {
    const all = [
      billingBanner(founder(trial("2026-11-04T17:00:00Z")), base),
      billingBanner(colleague({ kind: "payment_failed", periodEndsAt: null }), base),
      billingBanner(founder(ending("2026-11-05T17:00:00Z")), base),
      billingBanner(founder({ kind: "none", status: null }, false), { ...base, hadGrant: true }),
      billingBanner(founder({ kind: "none", status: null }, false), base),
      billingBanner(colleague({ kind: "none", status: "canceled" }, false), base),
      billingBanner(founder({ kind: "none", status: "canceled" }, false), base),
    ];
    const words = JSON.stringify(all);
    expect(words).not.toMatch(
      /\b(org|organi[sz]ation|founder|member|seat|paywall|beta|grandfather\w*|pass|plan|upgrade)\b/i,
    );
    expect(BILLING_BANNER_LINK.manage.href).toBe("/author/workspace#billing-heading");
    expect(BILLING_BANNER_LINK.start.href).toBe("/author/workspace#billing-heading");
    expect(BILLING_BANNER_LINK.subscribe.href).toBe("/author/workspace#billing-heading");
  });
});
