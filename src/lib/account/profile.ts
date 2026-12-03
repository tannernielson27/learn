import { z } from "zod";
import { isKnownTimeZone, supportedTimeZones } from "@/lib/classes/timeZone";
import { cleanDisplayName, displayNameLength } from "@/lib/live/displayName";
import type { Database } from "@/lib/supabase/database.types";
import {
  EMPTY_PROFILE,
  isTeacherRole,
  PROFILE_FIELDS,
  PROGRAM_TYPES,
  SCHOOL_NAME_MAX_LENGTH,
  STUDENT_COUNTS,
  type AccountProfile,
  type ProfileField,
  type ProgramType,
  type StudentCount,
} from "./profileOptions";

/**
 * School, program and time zone on the profile (#703). Pure: no React, no Next, no Supabase.
 *
 * A teacher may give a school name, a program type and a rough student count; everyone may give a
 * time zone. Every field is optional: a blank one is stored as null. The database checks the same
 * rules (`20261208000100_account_profile.sql`) and has the last word; these give the form a
 * readable sentence first.
 */

type OrgRole = Database["public"]["Enums"]["org_role"];
type ProfileRow = Database["public"]["Tables"]["profiles"]["Row"];

export const SCHOOL_NAME_TOO_LONG = `Keep the school name to ${SCHOOL_NAME_MAX_LENGTH} characters or fewer.`;
export const PROGRAM_TYPE_INVALID = "Choose ADN, BSN, PN or Other.";
export const STUDENT_COUNT_INVALID = "Choose how many students from the list.";
export const TIME_ZONE_INVALID = "Choose a time zone from the list.";

/** U+0085, which `cleanDisplayName` keeps; see `lib/auth/displayName.ts`. */
const NEXT_LINE = /\u0085/g;
const FALLBACK_ZONE = "UTC";

/**
 * A zone the select could have offered: in this runtime's `Intl.supportedValuesOf("timeZone")`,
 * or UTC, which the list may leave out. Where the runtime lists nothing, any zone Intl knows.
 */
export function isProfileTimeZone(
  zone: string,
  zones: readonly string[] = supportedTimeZones(),
): boolean {
  if (!isKnownTimeZone(zone)) return false;
  if (zone === FALLBACK_ZONE || zones.length === 0) return true;
  return zones.includes(zone);
}

/** A form value as text: a File, or nothing, is nothing typed. */
const text = z.preprocess((value) => (typeof value === "string" ? value : ""), z.string());

const schoolName = text
  .transform((typed) => cleanDisplayName(typed.replace(NEXT_LINE, " ")))
  .refine((name) => displayNameLength(name) <= SCHOOL_NAME_MAX_LENGTH, SCHOOL_NAME_TOO_LONG)
  .transform((name) => (name === "" ? null : name));

/** A choice from a list, or null for none chosen. */
function choice<T extends string>(values: readonly T[], message: string) {
  return text
    .transform((typed) => typed.trim())
    .refine((typed) => typed === "" || (values as readonly string[]).includes(typed), message)
    .transform((typed) => (typed === "" ? null : (typed as T)));
}

function timeZone(zones: readonly string[]) {
  return text
    .transform((typed) => typed.trim())
    .refine((zone) => zone === "" || isProfileTimeZone(zone, zones), TIME_ZONE_INVALID)
    .transform((zone) => (zone === "" ? null : zone));
}

/** What a save writes: the columns, in the database's names. A student's has no school columns. */
export interface ProfileUpdate {
  time_zone: string | null;
  school_name?: string | null;
  program_type?: ProgramType | null;
  student_count?: StudentCount | null;
}

export type ProfileFormResult =
  { ok: true; update: ProfileUpdate } | { ok: false; field: ProfileField; error: string };

export interface ProfileFormOptions {
  /** Whether the school fields are read at all. A student's form posts the time zone only. */
  teacher: boolean;
  /** The zones offered; this runtime's list by default. */
  zones?: readonly string[];
}

/**
 * Reads the profile form on the server. For anyone who is not a teacher the school fields are
 * not read, whatever the form carries, so the update never names their columns.
 */
export function parseProfileForm(
  formData: FormData,
  { teacher, zones = supportedTimeZones() }: ProfileFormOptions,
): ProfileFormResult {
  const shape = {
    timeZone: timeZone(zones),
    ...(teacher
      ? {
          schoolName,
          programType: choice(PROGRAM_TYPES, PROGRAM_TYPE_INVALID),
          studentCount: choice(STUDENT_COUNTS, STUDENT_COUNT_INVALID),
        }
      : {}),
  };
  const values = Object.fromEntries(
    Object.keys(shape).map((key) => [key, formData.get(PROFILE_FIELDS[key as ProfileField])]),
  );
  const parsed = z.object(shape).safeParse(values);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return {
      ok: false,
      field: (issue?.path[0] ?? "timeZone") as ProfileField,
      error: issue?.message ?? TIME_ZONE_INVALID,
    };
  }
  const data = parsed.data as {
    timeZone: string | null;
    schoolName?: string | null;
    programType?: ProgramType | null;
    studentCount?: StudentCount | null;
  };
  const update: ProfileUpdate = { time_zone: data.timeZone };
  if (teacher) {
    update.school_name = data.schoolName ?? null;
    update.program_type = data.programType ?? null;
    update.student_count = data.studentCount ?? null;
  }
  return { ok: true, update };
}

function oneOf<T extends string>(values: readonly T[], value: string | null): T | null {
  return value !== null && (values as readonly string[]).includes(value) ? (value as T) : null;
}

type ProfileColumns = Pick<
  ProfileRow,
  "school_name" | "program_type" | "student_count" | "time_zone" | "profile_prompted_at"
>;

/** The row as the app reads it. A value the app does not know reads as none; no row, as empty. */
export function profileFromRow(row: ProfileColumns | null): AccountProfile {
  if (!row) return EMPTY_PROFILE;
  return {
    schoolName: row.school_name,
    programType: oneOf(PROGRAM_TYPES, row.program_type),
    studentCount: oneOf(STUDENT_COUNTS, row.student_count),
    timeZone: row.time_zone,
    promptedAt: row.profile_prompted_at,
  };
}

/** What decides whether a teacher is asked, once, about their school after sign-up. */
export interface ProfilePromptState {
  role: OrgRole | null;
  promptedAt: string | null;
  /** The one-time welcome (#364) is open; the question waits until it has closed. */
  welcomeShowing: boolean;
}

/**
 * A teacher who has never been asked, once the welcome has closed. Saving or skipping stamps
 * `profile_prompted_at`, so it is never asked again on any device. Null (the profile could not
 * be read, or the column is not there yet) asks nothing.
 */
export function showProfilePrompt(state: ProfilePromptState | null): boolean {
  if (!state) return false;
  return isTeacherRole(state.role) && state.promptedAt === null && !state.welcomeShowing;
}
