/**
 * The account page's "Your classes" (#709): what each of a student's classes says, and the words
 * of leaving one. No React, no Next, no Supabase.
 *
 * Every row names the class's workspace when the database sends one, unlike the student home,
 * which names it only for a student whose classes span more than one (`studentClassInfo`): here
 * the student is choosing a class to leave, so they are told whose it is.
 */
import type { LeaveAnswer, StudentClass } from "@/lib/supabase/classInvites";

export interface YourClassRow {
  id: string;
  name: string;
  /** The workspace the class belongs to, as `my_classes()` names it; null when it names none. */
  workspaceName: string | null;
  /** "Joined Sep 23, 2026", or null for a date that cannot be read. */
  joined: string | null;
}

/** Said in the confirm step, before anything happens. Glossary words: a class has a class code. */
export const LEAVE_CLASS_WARNING =
  "You stop getting its assignments and live sessions. Your past answers stay with the class, " +
  "so your teacher keeps their records. You can rejoin with the class code.";

/** In place of every Leave class button, for the shared demo account. */
export const LEAVE_CLASS_DEMO = "The demo account is shared, so it cannot leave its classes.";

export const LEAVE_CLASS_FAILED = "The class could not be left just now. Try again in a moment.";

/** When `my_classes()` could not be read. */
export const YOUR_CLASSES_UNAVAILABLE =
  "Your classes could not be loaded just now. Try again in a moment.";

// Pinned to UTC so the server and every browser say the same day, as the workspace page does.
const JOINED = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });

function joinedLine(iso: string): string | null {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : `Joined ${JOINED.format(date)}`;
}

function workspaceOf(name: string | null): string | null {
  const trimmed = name?.trim();
  return trimmed ? trimmed : null;
}

/** One row per class, in the order `my_classes()` gives them (by name). */
export function yourClassRows(
  classes: readonly Pick<StudentClass, "id" | "name" | "joinedAt" | "workspaceName">[],
): YourClassRow[] {
  return classes.map((entry) => ({
    id: entry.id,
    name: entry.name,
    workspaceName: workspaceOf(entry.workspaceName),
    joined: joinedLine(entry.joinedAt),
  }));
}

/** The line over the list, where focus lands after leaving one. */
export function classCountLine(count: number): string {
  if (count === 0) return "You are not in a class yet.";
  return `You are in ${count} ${count === 1 ? "class" : "classes"}.`;
}

/**
 * What the confirm step is told. Finding no membership to delete counts as done: a second tap, or
 * a teacher who removed the student first, leaves them out of the class all the same.
 */
export function leaveClassOutcome(
  answer: LeaveAnswer,
): { ok: true } | { ok: false; message: string } {
  return answer === "unavailable" ? { ok: false, message: LEAVE_CLASS_FAILED } : { ok: true };
}
