import { describe, expect, it } from "vitest";
import {
  accessLabel,
  dateOrNever,
  lastEmailLabel,
  parsePeoplePage,
  parsePeopleSearch,
  roleLabel,
  toPerson,
  type PersonRow,
} from "./people";

const ROW: PersonRow = {
  profile_id: "p1",
  email: "ada@school.edu",
  display_name: "Ada",
  role: "instructor",
  org_id: "o1",
  org_name: "LeaRN",
  org_shared: true,
  access_source: "exempt",
  access_plan: "legacy",
  access_status: null,
  access_ends_at: null,
  email_confirmed: true,
  created_at: "2026-12-01T10:00:00Z",
  last_sign_in_at: null,
  last_email_kind: "owner_invite",
  last_email_status: "delivered",
  last_email_at: "2026-12-02T10:00:00Z",
  total_count: 1,
};

describe("toPerson", () => {
  it("camel-cases a full row", () => {
    expect(toPerson(ROW)).toEqual({
      profileId: "p1",
      email: "ada@school.edu",
      displayName: "Ada",
      role: "instructor",
      workspace: { id: "o1", name: "LeaRN", shared: true },
      access: { source: "exempt", plan: "legacy", status: null, endsAt: null },
      emailConfirmed: true,
      createdAt: "2026-12-01T10:00:00Z",
      lastSignInAt: null,
      lastEmail: { kind: "owner_invite", status: "delivered", at: "2026-12-02T10:00:00Z" },
      isFounder: false,
    });
    expect(toPerson({ ...ROW, is_founder: true }).isFounder).toBe(true);
  });

  it("answers nothing for what an account without a workspace or email does not have", () => {
    const person = toPerson({
      ...ROW,
      email: null,
      display_name: "  ",
      role: "superuser",
      org_id: null,
      org_shared: null,
      access_source: null,
      email_confirmed: null,
      last_email_kind: null,
    });
    expect(person).toMatchObject({
      email: "",
      displayName: null,
      role: null,
      workspace: null,
      access: null,
      emailConfirmed: false,
      lastEmail: null,
    });
  });
});

describe("the column words", () => {
  it("names roles as the glossary does", () => {
    expect(roleLabel("instructor")).toBe("Teacher");
    expect(roleLabel("admin")).toBe("Admin");
    expect(roleLabel("student")).toBe("Student");
    expect(roleLabel(null)).toBe("No role yet");
  });

  it("names access from its source", () => {
    const access = (
      source: string,
      extra: Partial<NonNullable<ReturnType<typeof toPerson>["access"]>> = {},
    ) => ({
      source,
      plan: null,
      status: null,
      endsAt: null,
      ...extra,
    });
    expect(accessLabel(null)).toBe("No workspace");
    expect(accessLabel(access("none"))).toBe("No access");
    expect(accessLabel(access("exempt"))).toBe("Free access");
    expect(accessLabel(access("grandfathered"))).toBe("Free access (grandfathered)");
    expect(accessLabel(access("beta", { endsAt: "2027-01-01T00:00:00Z" }))).toBe("Beta access");
    expect(accessLabel(access("semester", { endsAt: "2027-05-03T00:00:00Z" }))).toBe(
      "Semester pass, until May 3, 2027",
    );
    expect(accessLabel(access("program"))).toBe("Program");
    expect(accessLabel(access("mystery"))).toBe("Free access");
    expect(accessLabel(access("subscription", { plan: "team", status: "active" }))).toBe(
      "Team plan",
    );
    expect(
      accessLabel(
        access("subscription", {
          plan: "individual",
          status: "trialing",
          endsAt: "2026-12-10T00:00:00Z",
        }),
      ),
    ).toBe("Individual plan, free trial, until Dec 10, 2026");
    expect(accessLabel(access("subscription", { status: "past_due" }))).toBe(
      "Subscription, payment failed",
    );
  });

  it("names the latest email, its status and its date", () => {
    expect(lastEmailLabel(null)).toBe("None");
    expect(
      lastEmailLabel({ kind: "owner_invite", status: "delivered", at: "2026-12-02T10:00:00Z" }),
    ).toBe("Added by the owner, delivered, Dec 2, 2026");
    expect(lastEmailLabel({ kind: "welcome", status: "suppressed", at: null })).toBe(
      "Welcome, not sent, on the do-not-send list",
    );
    expect(lastEmailLabel({ kind: "new_kind", status: "odd", at: "not a date" })).toBe(
      "Email, odd",
    );
  });

  it("says Never for a date there is not", () => {
    expect(dateOrNever(null)).toBe("Never");
    expect(dateOrNever("nope")).toBe("Never");
    expect(dateOrNever("2026-12-01T10:00:00Z")).toBe("Dec 1, 2026");
  });
});

describe("the query", () => {
  it("reads one search line", () => {
    expect(parsePeopleSearch("  ada\n school ")).toBe("ada school");
    expect(parsePeopleSearch(["first", "second"])).toBe("first");
    expect(parsePeopleSearch(undefined)).toBe("");
    expect(parsePeopleSearch("x".repeat(300))).toHaveLength(200);
  });

  it("reads a page number, 1 for anything else", () => {
    expect(parsePeoplePage("3")).toBe(3);
    expect(parsePeoplePage(["2"])).toBe(2);
    expect(parsePeoplePage("0")).toBe(1);
    expect(parsePeoplePage("-1")).toBe(1);
    expect(parsePeoplePage("two")).toBe(1);
    expect(parsePeoplePage(undefined)).toBe(1);
  });
});
