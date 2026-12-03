import { describe, expect, it } from "vitest";
import {
  ACCESS_REMINDER_KINDS,
  SUPPORT_ADDRESS,
  accessReminderIdempotencyKey,
  renderAccessReminder,
  type AccessReminderContent,
} from "./accessReminder";

const EMOJI = /\p{Extended_Pictographic}/u;
// 3 November 2026, 08:05 in Mountain time (MST), when the daily job runs.
const NOW = new Date("2026-11-03T15:05:00Z");
const BILLING = "https://learn.example/author/workspace#billing-heading";

const base: AccessReminderContent = {
  grantId: "00000000-0000-4000-8000-0000000006a1",
  reminder: "founder_7d",
  grantKind: "semester",
  // 23:00 MST on 9 November.
  endsAt: "2026-11-10T06:00:00Z",
  founderEmail: "head@school.test",
  workspaceName: "Mercy College Nursing",
  contractRef: null,
  billingLink: BILLING,
  now: NOW,
};

describe("renderAccessReminder: a semester pass", () => {
  it("7 days out: what ends and when in Mountain time, and subscribe on the billing page", () => {
    const email = renderAccessReminder(base);
    expect(email).not.toBeNull();
    expect(email?.to).toBe("head@school.test");
    expect(email?.replyTo).toBe(SUPPORT_ADDRESS);
    expect(email?.subject).toBe("Your semester pass ends in 6 days");
    expect(email?.text).toContain('Your semester pass for "Mercy College Nursing" ends in 6 days.');
    expect(email?.text).toContain("It ends on 9 November 2026 at 23:00 MST (Mountain time).");
    expect(email?.text).toContain(
      "To keep teaching with LeaRN after that, subscribe on the billing page.",
    );
    expect(email?.text).toContain(`Open billing: ${BILLING}`);
    expect(email?.html).toContain(`href="${BILLING}"`);
  });

  it("1 day out: tomorrow", () => {
    const email = renderAccessReminder({
      ...base,
      reminder: "founder_1d",
      endsAt: "2026-11-04T20:00:00Z",
    });
    expect(email?.subject).toBe("Your semester pass ends tomorrow");
    expect(email?.text).toContain("It ends on 4 November 2026 at 13:00 MST (Mountain time).");
  });

  it("the same day: today, in daylight time too", () => {
    const summer = new Date("2027-06-01T15:05:00Z");
    const email = renderAccessReminder({
      ...base,
      reminder: "founder_1d",
      endsAt: "2027-06-01T23:00:00Z",
      now: summer,
    });
    expect(email?.subject).toBe("Your semester pass ends today");
    expect(email?.text).toContain("It ends on 1 June 2027 at 17:00 MDT (Mountain time).");
  });
});

describe("renderAccessReminder: a Program trial", () => {
  it("subscribe on the billing page, or reply about Program", () => {
    const email = renderAccessReminder({ ...base, grantKind: "program_trial" });
    expect(email?.subject).toBe("Your Program trial ends in 6 days");
    expect(email?.text).toContain('Your Program trial for "Mercy College Nursing" ends in 6 days.');
    expect(email?.text).toContain(
      "To keep teaching with LeaRN after that, subscribe on the billing page, or reply to this email to talk about Program for your school.",
    );
    expect(email?.replyTo).toBe(SUPPORT_ADDRESS);
  });
});

describe("renderAccessReminder: a Program contract", () => {
  // Through 31 January 2027: ends at midnight MST, the start of 1 February.
  const contract: AccessReminderContent = {
    ...base,
    reminder: "founder_30d",
    grantKind: "program",
    endsAt: "2027-02-01T07:00:00Z",
    contractRef: "INV-1042",
  };

  it("to the founder: its last day, and reply to renew; no button, no contract reference", () => {
    const email = renderAccessReminder({ ...contract, now: new Date("2027-01-05T15:05:00Z") });
    expect(email?.to).toBe("head@school.test");
    expect(email?.replyTo).toBe(SUPPORT_ADDRESS);
    expect(email?.subject).toBe("Your Program contract runs through 31 January 2027");
    expect(email?.text).toContain(
      'Your Program contract for "Mercy College Nursing" runs through 31 January 2027.',
    );
    expect(email?.text).toContain("Its last day is 26 days from today (Mountain time).");
    expect(email?.text).toContain(
      "To renew it, reply to this email and we will send the renewal invoice.",
    );
    expect(email?.text).not.toContain("INV-1042");
    expect(email?.html).not.toContain("<a ");
  });

  it.each([
    ["owner_60d", "2026-12-15T15:05:00Z", "47 days"],
    ["owner_30d", "2027-01-05T15:05:00Z", "26 days"],
  ] as const)("%s goes to support: send the renewal invoice", (reminder, now, days) => {
    const email = renderAccessReminder({ ...contract, reminder, now: new Date(now) });
    expect(email?.to).toBe(SUPPORT_ADDRESS);
    expect(email?.replyTo).toBeUndefined();
    expect(email?.subject).toBe(
      "Program for Mercy College Nursing ends 31 January 2027: send the renewal invoice",
    );
    expect(email?.text).toContain("Workspace: Mercy College Nursing");
    expect(email?.text).toContain("Started by: head@school.test");
    expect(email?.text).toContain("Contract reference: INV-1042");
    expect(email?.text).toContain(`Last day: 31 January 2027, ${days} from today (Mountain time).`);
    expect(email?.text).toContain(
      "Once it is paid: pnpm program extend head@school.test --ends YYYY-MM-DD",
    );
  });

  it("an owner reminder for a workspace with no founder still goes, and says so", () => {
    const email = renderAccessReminder({
      ...contract,
      reminder: "owner_30d",
      founderEmail: null,
      contractRef: null,
    });
    expect(email?.to).toBe(SUPPORT_ADDRESS);
    expect(email?.text).toContain("Started by: no one (the workspace has no founder)");
    expect(email?.text).toContain("Contract reference: none");
    expect(email?.text).toContain("Once it is paid: pnpm program extend <address> --ends");
  });
});

describe("renderAccessReminder: what it refuses", () => {
  it.each([
    ["a founder reminder with no address", { founderEmail: null }],
    ["an unknown reminder", { reminder: "founder_2d" }],
    ["an unknown kind of grant", { grantKind: "beta" }],
    ["a pass reminder on a contract", { grantKind: "program" }],
    ["a contract reminder on a pass", { reminder: "owner_30d" }],
    ["an end that is not a date", { endsAt: "soon" }],
  ])("draws nothing for %s", (_name, change) => {
    expect(renderAccessReminder({ ...base, ...change } as AccessReminderContent)).toBeNull();
  });
});

describe("renderAccessReminder: every email", () => {
  const all = [
    renderAccessReminder(base),
    renderAccessReminder({ ...base, grantKind: "program_trial", reminder: "founder_1d" }),
    renderAccessReminder({ ...base, grantKind: "program", reminder: "founder_30d" }),
    renderAccessReminder({ ...base, grantKind: "program", reminder: "owner_60d" }),
    renderAccessReminder({ ...base, grantKind: "program", reminder: "owner_30d" }),
  ];

  it("is plain and short, with no emoji", () => {
    for (const email of all) {
      expect(email).not.toBeNull();
      expect(`${email?.subject}${email?.text}${email?.html}`).not.toMatch(EMOJI);
      expect(email?.text.split("\n").filter(Boolean).length).toBeLessThanOrEqual(10);
    }
  });

  it("never says the words the glossary rules out to a founder", () => {
    for (const email of all.slice(0, 3)) {
      expect(`${email?.subject} ${email?.text}`).not.toMatch(
        /\b(org|organi[sz]ation|founder|member|seat|paywall|tier|upgrade|beta|code)\b/i,
      );
    }
  });

  it("escapes a workspace name in the HTML and keeps it to one clipped line", () => {
    const email = renderAccessReminder({
      ...base,
      workspaceName: `<b>Mercy</b>\n\t${"x".repeat(200)}`,
    });
    expect(email?.html).not.toContain("<b>Mercy</b>");
    expect(email?.html).toContain("&lt;b&gt;Mercy&lt;/b&gt;");
    expect(email?.text).not.toMatch(/\t/);
    const owner = renderAccessReminder({
      ...base,
      grantKind: "program",
      reminder: "owner_30d",
      workspaceName: `Mercy\r\nBcc: x@y.co ${"x".repeat(300)}`,
    });
    expect(owner?.subject).not.toMatch(/[\r\n]/);
    expect(owner?.subject.length).toBeLessThanOrEqual(200);
  });

  it("knows the five reminders the database sends", () => {
    expect(ACCESS_REMINDER_KINDS).toEqual([
      "founder_7d",
      "founder_1d",
      "founder_30d",
      "owner_60d",
      "owner_30d",
    ]);
  });
});

describe("accessReminderIdempotencyKey", () => {
  it("names the grant, the reminder and the end, never an address", () => {
    expect(accessReminderIdempotencyKey(base)).toBe(
      "access-reminder:00000000-0000-4000-8000-0000000006a1:founder_7d:1794290400",
    );
    expect(accessReminderIdempotencyKey(base)).toMatch(/^[\w:.-]+$/);
  });
});
