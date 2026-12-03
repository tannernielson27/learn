import type { Database } from "@/lib/supabase/database.types";

/**
 * The profile's choices and limits (#703), with no zod, so the browser's forms can import them:
 * the parsing that decides what is stored lives in `profile.ts`, on the server.
 *
 * Every value here is one the database checks (`20261208000100_account_profile.sql`); change
 * both together.
 */

type OrgRole = Database["public"]["Enums"]["org_role"];

/** `profiles.program_type`. Stored in lower case, shown as the letters nurses use. */
export const PROGRAM_TYPES = ["adn", "bsn", "pn", "other"] as const;
export type ProgramType = (typeof PROGRAM_TYPES)[number];

export const PROGRAM_TYPE_LABELS: Record<ProgramType, string> = {
  adn: "ADN",
  bsn: "BSN",
  pn: "PN",
  other: "Other",
};

/** `profiles.student_count`: a rough band, never a number. */
export const STUDENT_COUNTS = ["under_25", "25_to_100", "100_to_250", "over_250"] as const;
export type StudentCount = (typeof STUDENT_COUNTS)[number];

export const STUDENT_COUNT_LABELS: Record<StudentCount, string> = {
  under_25: "Under 25",
  "25_to_100": "25 to 100",
  "100_to_250": "100 to 250",
  over_250: "Over 250",
};

/** The column's check: `char_length(school_name) between 1 and 120`. */
export const SCHOOL_NAME_MAX_LENGTH = 120;

/** The form's field names, shared by the forms and the parser. */
export const PROFILE_FIELDS = {
  schoolName: "schoolName",
  programType: "programType",
  studentCount: "studentCount",
  timeZone: "timeZone",
} as const;
export type ProfileField = keyof typeof PROFILE_FIELDS;

/** The profile as the app reads it. Every field is optional, so every one may be null. */
export interface AccountProfile {
  schoolName: string | null;
  programType: ProgramType | null;
  studentCount: StudentCount | null;
  /** An IANA name, such as `America/Denver`. */
  timeZone: string | null;
  /** When this teacher was asked after sign-up, saved or skipped; null until then. */
  promptedAt: string | null;
}

export const EMPTY_PROFILE: AccountProfile = {
  schoolName: null,
  programType: null,
  studentCount: null,
  timeZone: null,
  promptedAt: null,
};

/** School, program type and student count are a teacher's fields; everyone has a time zone. */
export function isTeacherRole(role: OrgRole | null): boolean {
  return role === "instructor" || role === "admin";
}

/** The profile form's answer from its Server Function. */
export type ProfileFormState =
  | { status: "idle" }
  | { status: "saved" }
  | { status: "skipped" }
  | { status: "error"; error: string; field: ProfileField | null };
