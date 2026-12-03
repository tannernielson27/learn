import { describe, expect, it } from "vitest";
import {
  isProfileTimeZone,
  parseProfileForm,
  profileFromRow,
  PROGRAM_TYPE_INVALID,
  SCHOOL_NAME_TOO_LONG,
  showProfilePrompt,
  STUDENT_COUNT_INVALID,
  TIME_ZONE_INVALID,
} from "./profile";
import {
  EMPTY_PROFILE,
  isTeacherRole,
  PROGRAM_TYPE_LABELS,
  PROGRAM_TYPES,
  SCHOOL_NAME_MAX_LENGTH,
  STUDENT_COUNT_LABELS,
  STUDENT_COUNTS,
} from "./profileOptions";

const ZONES = ["America/Chicago", "America/Denver", "Europe/London"];

function form(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

describe("the options", () => {
  it("are the four program types and the four bands the database checks", () => {
    expect(PROGRAM_TYPES).toEqual(["adn", "bsn", "pn", "other"]);
    expect(STUDENT_COUNTS).toEqual(["under_25", "25_to_100", "100_to_250", "over_250"]);
    expect(SCHOOL_NAME_MAX_LENGTH).toBe(120);
  });

  it("label each one in the interface's words", () => {
    expect(PROGRAM_TYPES.map((type) => PROGRAM_TYPE_LABELS[type])).toEqual([
      "ADN",
      "BSN",
      "PN",
      "Other",
    ]);
    expect(STUDENT_COUNTS.map((band) => STUDENT_COUNT_LABELS[band])).toEqual([
      "Under 25",
      "25 to 100",
      "100 to 250",
      "Over 250",
    ]);
  });

  it("count instructors and admins as teachers, and nobody else", () => {
    expect(isTeacherRole("instructor")).toBe(true);
    expect(isTeacherRole("admin")).toBe(true);
    expect(isTeacherRole("student")).toBe(false);
    expect(isTeacherRole(null)).toBe(false);
  });
});

describe("isProfileTimeZone", () => {
  it("takes a zone in the runtime's list, and UTC", () => {
    expect(isProfileTimeZone("America/Chicago", ZONES)).toBe(true);
    expect(isProfileTimeZone("UTC", ZONES)).toBe(true);
  });

  it("refuses a zone the list does not hold, even one Intl knows", () => {
    expect(isProfileTimeZone("Asia/Tokyo", ZONES)).toBe(false);
  });

  it("refuses what is not a zone at all", () => {
    for (const zone of ["", "Mars/Olympus_Mons", "+05:00", `America/${"x".repeat(60)}`]) {
      expect(isProfileTimeZone(zone, ZONES)).toBe(false);
    }
  });

  it("falls back to what Intl knows where the runtime lists no zones", () => {
    expect(isProfileTimeZone("Asia/Tokyo", [])).toBe(true);
    expect(isProfileTimeZone("Mars/Olympus_Mons", [])).toBe(false);
  });

  it("reads the runtime's own list by default", () => {
    expect(isProfileTimeZone("Europe/London")).toBe(true);
    expect(isProfileTimeZone("Mars/Olympus_Mons")).toBe(false);
  });
});

describe("parseProfileForm for a teacher", () => {
  const teacher = { teacher: true, zones: ZONES };

  it("reads every field, cleaning the school name as names are cleaned", () => {
    expect(
      parseProfileForm(
        form({
          schoolName: "  Westfield   College\u0085of Nursing ",
          programType: "bsn",
          studentCount: "25_to_100",
          timeZone: "America/Chicago",
        }),
        teacher,
      ),
    ).toEqual({
      ok: true,
      update: {
        school_name: "Westfield College of Nursing",
        program_type: "bsn",
        student_count: "25_to_100",
        time_zone: "America/Chicago",
      },
    });
  });

  it("stores a blank field, or one left out, as null: every field is optional", () => {
    expect(
      parseProfileForm(form({ schoolName: "   ", programType: "", timeZone: "" }), teacher),
    ).toEqual({
      ok: true,
      update: { school_name: null, program_type: null, student_count: null, time_zone: null },
    });
  });

  it("keeps a school name of 120 characters, counted as a reader counts them", () => {
    const name = "é".repeat(SCHOOL_NAME_MAX_LENGTH);
    const result = parseProfileForm(form({ schoolName: name }), teacher);
    expect(result).toMatchObject({ ok: true, update: { school_name: name } });
  });

  it("refuses a longer school name rather than cutting it", () => {
    expect(
      parseProfileForm(form({ schoolName: "a".repeat(SCHOOL_NAME_MAX_LENGTH + 1) }), teacher),
    ).toEqual({ ok: false, field: "schoolName", error: SCHOOL_NAME_TOO_LONG });
  });

  it("refuses a program type or a band that is not listed", () => {
    expect(parseProfileForm(form({ programType: "msn" }), teacher)).toEqual({
      ok: false,
      field: "programType",
      error: PROGRAM_TYPE_INVALID,
    });
    expect(parseProfileForm(form({ programType: "BSN" }), teacher)).toMatchObject({ ok: false });
    expect(parseProfileForm(form({ studentCount: "250_plus" }), teacher)).toEqual({
      ok: false,
      field: "studentCount",
      error: STUDENT_COUNT_INVALID,
    });
  });

  it("refuses a time zone that is not in the list", () => {
    expect(parseProfileForm(form({ timeZone: "Mars/Olympus_Mons" }), teacher)).toEqual({
      ok: false,
      field: "timeZone",
      error: TIME_ZONE_INVALID,
    });
  });

  it("treats a file where text belongs as nothing typed", () => {
    const data = new FormData();
    data.set("schoolName", new Blob(["x"]), "x.txt");
    expect(parseProfileForm(data, teacher)).toMatchObject({
      ok: true,
      update: { school_name: null },
    });
  });
});

describe("parseProfileForm for a student", () => {
  const student = { teacher: false, zones: ZONES };

  it("reads the time zone only, and never names the school columns", () => {
    const result = parseProfileForm(
      form({ timeZone: "Europe/London", schoolName: "Sneaky", programType: "bsn" }),
      student,
    );
    expect(result).toEqual({ ok: true, update: { time_zone: "Europe/London" } });
  });

  it("ignores a bad school field it does not read", () => {
    expect(parseProfileForm(form({ programType: "nope" }), student)).toEqual({
      ok: true,
      update: { time_zone: null },
    });
  });
});

describe("profileFromRow", () => {
  it("reads the row's columns", () => {
    expect(
      profileFromRow({
        school_name: "Westfield",
        program_type: "pn",
        student_count: "over_250",
        time_zone: "America/Denver",
        profile_prompted_at: "2026-12-08T00:00:00Z",
      }),
    ).toEqual({
      schoolName: "Westfield",
      programType: "pn",
      studentCount: "over_250",
      timeZone: "America/Denver",
      promptedAt: "2026-12-08T00:00:00Z",
    });
  });

  it("reads a value it does not know as none, and no row as an empty profile", () => {
    expect(
      profileFromRow({
        school_name: null,
        program_type: "msn",
        student_count: "lots",
        time_zone: null,
        profile_prompted_at: null,
      }),
    ).toEqual(EMPTY_PROFILE);
    expect(profileFromRow(null)).toEqual(EMPTY_PROFILE);
  });
});

describe("showProfilePrompt", () => {
  const base = { role: "instructor" as const, promptedAt: null, welcomeShowing: false };

  it("asks a teacher who has not been asked", () => {
    expect(showProfilePrompt(base)).toBe(true);
    expect(showProfilePrompt({ ...base, role: "admin" })).toBe(true);
  });

  it("never asks again once saved or skipped", () => {
    expect(showProfilePrompt({ ...base, promptedAt: "2026-12-08T00:00:00Z" })).toBe(false);
  });

  it("waits until the welcome has closed", () => {
    expect(showProfilePrompt({ ...base, welcomeShowing: true })).toBe(false);
  });

  it("never asks a student or an account with no role", () => {
    expect(showProfilePrompt({ ...base, role: "student" })).toBe(false);
    expect(showProfilePrompt({ ...base, role: null })).toBe(false);
  });

  it("asks nothing when the profile could not be read", () => {
    expect(showProfilePrompt(null)).toBe(false);
  });
});
