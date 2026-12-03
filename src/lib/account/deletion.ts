/**
 * Delete your account (#708): the words and the rules the account page, its Server Functions and
 * the emails share. Pure: no React, no Next, no Supabase.
 *
 * The database decides (migration 20261208000400_account_deletion): `account_deletion_preview`
 * says what deleting would mean for this person, `request_account_deletion` answers one word,
 * and a daily job deletes the account on its day. This file turns those into sentences.
 */

/** Where a person deletes their account, and where a pending account is sent from every page. */
export const DELETE_ACCOUNT_PATH = "/account/delete";

/** The wait between asking and the deletion. */
export const DELETION_WAIT_DAYS = 14;

const DAY_MS = 24 * 60 * 60 * 1000;

/** The day an account asked for now would be deleted after: 14 days on, as the database sets it. */
export function deleteAfterIfAskedNow(now: Date = new Date()): Date {
  return new Date(now.getTime() + DELETION_WAIT_DAYS * DAY_MS);
}

/** The daily job runs at 05:17 UTC (`learn-account-deletion`); an account goes at its first run. */
const JOB_HOUR_UTC = 5;
const JOB_MINUTE_UTC = 17;

const ZONE = "America/Denver";
const DAY = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: ZONE,
});

/** The first run of the daily job at or after `deleteAfter`: when the account actually goes. */
export function deletionMoment(deleteAfter: Date): Date {
  const run = new Date(
    Date.UTC(
      deleteAfter.getUTCFullYear(),
      deleteAfter.getUTCMonth(),
      deleteAfter.getUTCDate(),
      JOB_HOUR_UTC,
      JOB_MINUTE_UTC,
    ),
  );
  if (run.getTime() < deleteAfter.getTime()) run.setUTCDate(run.getUTCDate() + 1);
  return run;
}

/** "17 December 2026": the day the account is deleted, in Mountain time, as every email says. */
export function deletionDayWords(deleteAfter: Date): string {
  return DAY.format(deletionMoment(deleteAfter));
}

/** A colleague who could take a workspace over. */
export interface Colleague {
  id: string;
  name: string | null;
}

/** `account_deletion_preview`, read. */
export interface DeletionPreview {
  role: "instructor" | "admin" | "student" | null;
  workspaceName: string | null;
  sharedWorkspace: boolean;
  isFounder: boolean;
  colleagues: Colleague[];
  studentCount: number;
  studentsDepend: boolean;
  hasSubscription: boolean;
  platformOwner: boolean;
  classCount: number;
  /** Set when a deletion is already pending. */
  pendingDeleteAfter: Date | null;
}

export type RequestOutcome =
  | "requested"
  | "already_requested"
  | "platform_owner"
  | "has_subscription"
  | "needs_successor"
  | "needs_close";

const OUTCOMES: readonly RequestOutcome[] = [
  "requested",
  "already_requested",
  "platform_owner",
  "has_subscription",
  "needs_successor",
  "needs_close",
];

export function isRequestOutcome(value: unknown): value is RequestOutcome {
  return typeof value === "string" && (OUTCOMES as readonly string[]).includes(value);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function asColleagues(value: unknown): Colleague[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    const { id, name } = (entry ?? {}) as { id?: unknown; name?: unknown };
    if (typeof id !== "string" || !UUID.test(id)) return [];
    return [{ id, name: typeof name === "string" && name.trim() ? name.trim() : null }];
  });
}

const ROLES = new Set(["instructor", "admin", "student"]);

/** One row of `account_deletion_preview`, as PostgREST returns it, or null when it is not one. */
export function parseDeletionPreview(row: unknown): DeletionPreview | null {
  if (row === null || typeof row !== "object") return null;
  const r = row as Record<string, unknown>;
  const role = typeof r.role === "string" && ROLES.has(r.role) ? r.role : null;
  const after =
    typeof r.pending_delete_after === "string" ? new Date(r.pending_delete_after) : null;
  return {
    role: role as DeletionPreview["role"],
    workspaceName: typeof r.workspace_name === "string" ? r.workspace_name : null,
    sharedWorkspace: r.shared_workspace === true,
    isFounder: r.is_founder === true,
    colleagues: asColleagues(r.colleagues),
    studentCount: typeof r.student_count === "number" ? r.student_count : 0,
    studentsDepend: r.students_depend === true,
    hasSubscription: r.has_subscription === true,
    platformOwner: r.platform_owner === true,
    classCount: typeof r.class_count === "number" ? r.class_count : 0,
    pendingDeleteAfter: after && !Number.isNaN(after.getTime()) ? after : null,
  };
}

export function isTeacher(preview: DeletionPreview): boolean {
  return preview.role === "instructor" || preview.role === "admin";
}

/** A founder whose workspace other teachers are still in names one to take it over. */
export function needsSuccessor(preview: DeletionPreview): boolean {
  return isTeacher(preview) && preview.isFounder && preview.colleagues.length > 0;
}

/** The last teacher of a workspace students still depend on agrees that it closes. */
export function needsClose(preview: DeletionPreview): boolean {
  return (
    isTeacher(preview) &&
    !preview.sharedWorkspace &&
    preview.colleagues.length === 0 &&
    preview.studentsDepend
  );
}

/** Why the form is not offered at all, or null when it is. */
export function blockedReason(preview: DeletionPreview): string | null {
  if (preview.platformOwner) return OUTCOME_ERRORS.platform_owner;
  if (preview.hasSubscription) return OUTCOME_ERRORS.has_subscription;
  return null;
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/**
 * What happens, for this person, in the order it happens. Glossary wording: workspace, class,
 * live session, teacher, student.
 */
export function consequences(preview: DeletionPreview, deleteAfter: Date): string[] {
  const day = deletionDayWords(deleteAfter);
  const lines = [
    `Your account is locked now and deleted on ${day}. Until then you can sign in and cancel, and everything comes back as it was.`,
    "We email you now, again about 2 days before, and once it is done.",
  ];

  if (isTeacher(preview)) {
    const workspace = preview.workspaceName ? `"${preview.workspaceName}"` : "your workspace";
    if (preview.colleagues.length > 0) {
      lines.push(
        `The quizzes, questions, classes and results you made stay in ${workspace} for the other teachers. Live sessions you are running there end.`,
      );
      if (preview.isFounder) {
        lines.push(`The colleague you choose below takes over ${workspace}.`);
      }
    } else if (preview.sharedWorkspace) {
      lines.push(`What you made stays in ${workspace}.`);
    } else if (preview.studentsDepend) {
      lines.push(
        `You are the only teacher in ${workspace}, so it closes: its live sessions end, ${plural(preview.studentCount, "student leaves", "students leave")} its classes, and it is deleted 30 days later with everything in it, students' answers included.`,
        "If someone should keep it, invite a colleague to the workspace first, and they can take it over.",
      );
    } else {
      lines.push(
        `You are the only teacher in ${workspace}, so it closes and is deleted 30 days later with everything in it.`,
      );
    }
  } else if (preview.role === "student") {
    lines.push(
      preview.classCount > 0
        ? `You leave your ${plural(preview.classCount, "class", "classes")}.`
        : "You are in no class, so no class changes.",
      'Your answers in live sessions stay with the class, shown as "Deleted student". Your assignments, practice and review go with your account.',
    );
  }

  lines.push(
    "After that your name, email address, sign-in and settings are gone. Records that keep no name stay: the history of what changed, and a scrambled form of your address in our email log.",
  );
  return lines;
}

/** What each refusal tells the person. */
export const OUTCOME_ERRORS: Record<
  Exclude<RequestOutcome, "requested" | "already_requested">,
  string
> = {
  platform_owner:
    "This account runs LeaRN for everyone, so it cannot be deleted here. Ask another owner.",
  has_subscription:
    "Your workspace still has a subscription. Cancel it in Billing first, so nothing is charged after you go.",
  needs_successor: "Choose the colleague who takes over your workspace.",
  needs_close: "Tick the box to agree that your workspace closes.",
};

export const DEMO_DELETE_REFUSED = "The demo account is shared, so it cannot be deleted.";
export const EMAIL_MISMATCH = "Type the email address you sign in with, exactly as it is.";
export const DELETE_RATE_LIMITED = "Too many tries. Wait a few minutes and try again.";
export const DELETE_FAILED = "Your account could not be set to delete just now. Try again.";
export const CANCEL_FAILED = "The deletion could not be cancelled just now. Try again.";

/** The typed confirmation: the sign-in address, ignoring case and outer spaces. */
export function confirmationMatches(typed: unknown, email: string): boolean {
  if (typeof typed !== "string") return false;
  const want = email.trim().toLowerCase();
  return want.length > 0 && typed.trim().toLowerCase() === want;
}

/** A form's successor field: a uuid, or null. */
export function parseSuccessor(value: unknown): string | null {
  return typeof value === "string" && UUID.test(value.trim()) ? value.trim().toLowerCase() : null;
}
