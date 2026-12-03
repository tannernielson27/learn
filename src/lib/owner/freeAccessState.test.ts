import { describe, expect, it } from "vitest";
import {
  FREE_ACCESS_FIELD_MESSAGES,
  FREE_ACCESS_WORDS,
  endsLabel,
  freeAccessActionsFor,
  grantedByLabel,
  isFreeAccessAction,
  kindLabel,
  parseDay,
  parseFreeAccessForm,
  type FreeAccessTarget,
} from "./freeAccessState";

const PROFILE = "00000000-0000-4000-8000-0000000006b1";
const GRANT = "00000000-0000-4000-8000-0000000006c1";

function form(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

const TARGET: FreeAccessTarget = {
  profileId: PROFILE,
  name: "Bea",
  email: "bea@school.edu",
  workspaceName: "Ward 4",
  grant: null,
};

function withGrant(kind: string): FreeAccessTarget {
  return { ...TARGET, grant: { grantId: GRANT, kind, expiresAt: null, teacherCap: null } };
}

describe("which free access actions a founder's row offers", () => {
  it("offers to give when the workspace has nothing", () => {
    expect(freeAccessActionsFor(TARGET)).toEqual(["give_access", "give_program"]);
  });

  it("offers a Program and Revoke over beta, grandfathered or a trial", () => {
    for (const kind of ["beta", "grandfathered", "exempt", "program_trial"]) {
      expect(freeAccessActionsFor(withGrant(kind))).toEqual(["give_program", "revoke"]);
    }
  });

  it("offers Extend and Revoke for a Program, and nothing for a semester pass", () => {
    expect(freeAccessActionsFor(withGrant("program"))).toEqual(["extend_program", "revoke"]);
    expect(freeAccessActionsFor(withGrant("semester"))).toEqual([]);
  });

  it("words each dialog with the workspace's name and a confirm that says the move", () => {
    expect(FREE_ACCESS_WORDS.give_access.title(TARGET)).toBe("Give Ward 4 free access?");
    expect(FREE_ACCESS_WORDS.revoke.title(TARGET)).toBe("Revoke Ward 4's free access?");
    expect(FREE_ACCESS_WORDS.extend_program.title(TARGET)).toBe("Extend Ward 4's Program?");
    expect(FREE_ACCESS_WORDS.give_program.title(TARGET)).toBe("Give Ward 4 a Program?");
    for (const words of Object.values(FREE_ACCESS_WORDS)) {
      expect(words.confirm).not.toMatch(/^(OK|Yes)$/);
      expect(`${words.button} ${words.description}`).not.toMatch(/comp|promo|coupon|\$/i);
    }
  });
});

describe("the Free access list's words", () => {
  it("names each kind", () => {
    expect(kindLabel("beta")).toBe("Beta access");
    expect(kindLabel("grandfathered")).toBe("Free access (grandfathered)");
    expect(kindLabel("program_trial")).toBe("Program trial");
    expect(kindLabel("something")).toBe("Free access");
  });

  it("gives the last day in Mountain time, or no end date", () => {
    expect(endsLabel("2031-04-01T06:00:00Z")).toBe("Through 31 March 2031");
    expect(endsLabel(null)).toBe("No end date");
  });

  it("says who gave it, never an id", () => {
    expect(grantedByLabel("owner:00000000-0000-4000-8000-000000000001")).toBe(
      "An owner, on People",
    );
    expect(grantedByLabel("program:owner:00000000-0000-4000-8000-000000000001")).toBe(
      "An owner, on People",
    );
    expect(grantedByLabel("beta_pass:abc")).toBe("A beta pass link");
    expect(grantedByLabel("program:owner")).toBe("The Program script");
    expect(grantedByLabel("migration")).toBe("When billing started");
    expect(grantedByLabel(null)).toBe("Not recorded");
  });
});

describe("parseFreeAccessForm", () => {
  it("knows its four actions", () => {
    expect(isFreeAccessAction("revoke")).toBe(true);
    expect(isFreeAccessAction("exempt")).toBe(false);
    expect(parseFreeAccessForm(form({ action: "comp" }))).toEqual({
      ok: false,
      action: "give_access",
      message: FREE_ACCESS_FIELD_MESSAGES.notFound,
    });
  });

  it("reads Give free access: a kind, a reason, an optional last day", () => {
    expect(
      parseFreeAccessForm(
        form({
          action: "give_access",
          profile_id: PROFILE,
          kind: "beta",
          reason: "  Spring   pilot ",
          ends_on: "2031-03-31",
        }),
      ),
    ).toEqual({
      ok: true,
      value: {
        action: "give_access",
        profileId: PROFILE,
        kind: "beta",
        reason: "Spring pilot",
        endsOn: "2031-03-31",
      },
    });
  });

  it("refuses exempt, a missing reason and a date that is not a day", () => {
    const base = { action: "give_access", profile_id: PROFILE, reason: "r" };
    expect(parseFreeAccessForm(form({ ...base, kind: "exempt" }))).toMatchObject({
      ok: false,
      field: "kind",
    });
    expect(parseFreeAccessForm(form({ ...base, kind: "beta", reason: " " }))).toMatchObject({
      ok: false,
      field: "reason",
    });
    expect(
      parseFreeAccessForm(form({ ...base, kind: "beta", reason: "x".repeat(501) })),
    ).toMatchObject({
      ok: false,
      field: "reason",
      message: FREE_ACCESS_FIELD_MESSAGES.reasonTooLong,
    });
    expect(
      parseFreeAccessForm(form({ ...base, kind: "beta", ends_on: "2031-02-30" })),
    ).toMatchObject({ ok: false, field: "ends_on" });
    expect(parseFreeAccessForm(form({ ...base, kind: "beta", profile_id: "x" }))).toMatchObject({
      ok: false,
      message: FREE_ACCESS_FIELD_MESSAGES.notFound,
    });
  });

  it("reads a Program trial: band only, no dates", () => {
    expect(
      parseFreeAccessForm(
        form({
          action: "give_program",
          profile_id: PROFILE,
          kind: "program_trial",
          band: "m",
          ends_on: "",
        }),
      ),
    ).toEqual({
      ok: true,
      value: {
        action: "give_program",
        profileId: PROFILE,
        kind: "program_trial",
        band: "M",
        teacherCap: null,
        startsOn: null,
        endsOn: null,
        contractRef: null,
        reason: null,
      },
    });
  });

  it("reads a Program: band, XL cap, dates and a contract reference", () => {
    expect(
      parseFreeAccessForm(
        form({
          action: "give_program",
          profile_id: PROFILE,
          kind: "program",
          band: "XL",
          teacher_cap: "120",
          starts_on: "2027-01-01",
          ends_on: "2027-12-31",
          contract_ref: "INV-1",
          reason: "Signed",
        }),
      ),
    ).toMatchObject({
      ok: true,
      value: { band: "XL", teacherCap: 120, startsOn: "2027-01-01", contractRef: "INV-1" },
    });
  });

  it("refuses a Program without a band, cap, last day or reference", () => {
    const base = {
      action: "give_program",
      profile_id: PROFILE,
      kind: "program",
      band: "L",
      ends_on: "2027-12-31",
      contract_ref: "INV-1",
    };
    expect(parseFreeAccessForm(form({ ...base, kind: "beta" }))).toMatchObject({ field: "kind" });
    expect(parseFreeAccessForm(form({ ...base, band: "XXL" }))).toMatchObject({ field: "band" });
    expect(parseFreeAccessForm(form({ ...base, band: "XL", teacher_cap: "501" }))).toMatchObject({
      field: "teacher_cap",
    });
    expect(parseFreeAccessForm(form({ ...base, band: "XL" }))).toMatchObject({
      field: "teacher_cap",
    });
    expect(parseFreeAccessForm(form({ ...base, ends_on: "" }))).toMatchObject({
      field: "ends_on",
      message: FREE_ACCESS_FIELD_MESSAGES.endsOnNeeded,
    });
    expect(parseFreeAccessForm(form({ ...base, starts_on: "soon" }))).toMatchObject({
      field: "starts_on",
    });
    expect(parseFreeAccessForm(form({ ...base, contract_ref: " " }))).toMatchObject({
      field: "contract_ref",
    });
  });

  it("reads Extend and needs its last day", () => {
    expect(
      parseFreeAccessForm(
        form({ action: "extend_program", profile_id: PROFILE, ends_on: "2028-08-31" }),
      ),
    ).toEqual({
      ok: true,
      value: { action: "extend_program", profileId: PROFILE, endsOn: "2028-08-31" },
    });
    expect(
      parseFreeAccessForm(form({ action: "extend_program", profile_id: PROFILE })),
    ).toMatchObject({ ok: false, field: "ends_on" });
  });

  it("reads Revoke: the grant, a reason, and Tell them only when ticked", () => {
    expect(parseFreeAccessForm(form({ action: "revoke", grant_id: GRANT }))).toEqual({
      ok: true,
      value: { action: "revoke", grantId: GRANT, reason: null, tellThem: false },
    });
    expect(
      parseFreeAccessForm(
        form({ action: "revoke", grant_id: GRANT, reason: "Over", tell_them: "on" }),
      ),
    ).toEqual({
      ok: true,
      value: { action: "revoke", grantId: GRANT, reason: "Over", tellThem: true },
    });
    expect(parseFreeAccessForm(form({ action: "revoke", grant_id: "1" }))).toMatchObject({
      ok: false,
    });
  });

  it("checks a calendar day", () => {
    expect(parseDay("2028-02-29")).toBe("2028-02-29");
    expect(parseDay("2027-02-29")).toBeNull();
    expect(parseDay("31/03/2031")).toBeNull();
  });
});
