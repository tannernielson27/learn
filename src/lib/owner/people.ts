/**
 * The People page's rows (#687), as `owner_list_people` answers them, and the words each column
 * shows. Pure: no React, no Next, no Supabase. Owner-only words (ADR 0021): a teacher or a student
 * never sees them.
 */
import { formatWorkspaceDate } from "@/lib/workspace/workspace";

/** One person, camel-cased. Every value but the id can be missing. */
export interface Person {
  profileId: string;
  email: string;
  displayName: string | null;
  role: "instructor" | "admin" | "student" | null;
  workspace: { id: string; name: string; shared: boolean } | null;
  access: {
    /** `private.org_plan`'s source: a grant kind, `subscription` or `none`. */
    source: string;
    plan: string | null;
    /** The subscription's Stripe status, when the source is a subscription. */
    status: string | null;
    endsAt: string | null;
  } | null;
  emailConfirmed: boolean;
  createdAt: string | null;
  lastSignInAt: string | null;
  lastEmail: { kind: string; status: string; at: string | null } | null;
  /** They started their workspace and teach in it: their row offers free access (#689). */
  isFounder: boolean;
}

/** A row as the database sends it: the generated types say string, the truth is string or null. */
export interface PersonRow {
  profile_id: string;
  email: string | null;
  display_name: string | null;
  role: string | null;
  org_id: string | null;
  org_name: string | null;
  org_shared: boolean | null;
  access_source: string | null;
  access_plan: string | null;
  access_status: string | null;
  access_ends_at: string | null;
  email_confirmed: boolean | null;
  created_at: string | null;
  last_sign_in_at: string | null;
  last_email_kind: string | null;
  last_email_status: string | null;
  last_email_at: string | null;
  is_founder?: boolean | null;
  total_count: number | null;
}

/** How many people one page lists. */
export const PEOPLE_PAGE_SIZE = 50;

const ROLES = new Set(["instructor", "admin", "student"]);

export function toPerson(row: PersonRow): Person {
  return {
    profileId: row.profile_id,
    email: row.email ?? "",
    displayName: row.display_name?.trim() ? row.display_name : null,
    role: row.role && ROLES.has(row.role) ? (row.role as Person["role"]) : null,
    workspace: row.org_id
      ? { id: row.org_id, name: row.org_name ?? "", shared: row.org_shared === true }
      : null,
    access:
      row.org_id && row.access_source
        ? {
            source: row.access_source,
            plan: row.access_plan,
            status: row.access_status,
            endsAt: row.access_ends_at,
          }
        : null,
    emailConfirmed: row.email_confirmed === true,
    createdAt: row.created_at,
    lastSignInAt: row.last_sign_in_at,
    lastEmail: row.last_email_kind
      ? { kind: row.last_email_kind, status: row.last_email_status ?? "", at: row.last_email_at }
      : null,
    isFounder: row.is_founder === true,
  };
}

/** The glossary's words: a teacher (instructor), an admin, a student, or no role yet. */
export function roleLabel(role: Person["role"]): string {
  switch (role) {
    case "instructor":
      return "Teacher";
    case "admin":
      return "Admin";
    case "student":
      return "Student";
    default:
      return "No role yet";
  }
}

const GRANT_WORDS: Record<string, string> = {
  exempt: "Free access",
  grandfathered: "Free access (grandfathered)",
  beta: "Beta access",
  semester: "Semester pass",
  program_trial: "Program trial",
  program: "Program",
};

const PLAN_WORDS: Record<string, string> = {
  individual: "Individual plan",
  team: "Team plan",
  program: "Program",
};

function until(endsAt: string | null): string {
  const date = endsAt ? formatWorkspaceDate(endsAt) : "";
  return date ? `, until ${date}` : "";
}

/** What the workspace has: "Free access", "Team plan, free trial", "No access", or no workspace. */
export function accessLabel(access: Person["access"]): string {
  if (!access) return "No workspace";
  if (access.source === "none") return "No access";
  if (access.source === "subscription") {
    const plan = (access.plan && PLAN_WORDS[access.plan]) || "Subscription";
    if (access.status === "trialing") return `${plan}, free trial${until(access.endsAt)}`;
    if (access.status === "past_due") return `${plan}, payment failed`;
    return plan;
  }
  const grant = GRANT_WORDS[access.source] ?? "Free access";
  return access.source === "exempt" || access.source === "grandfathered" || access.source === "beta"
    ? grant
    : `${grant}${until(access.endsAt)}`;
}

export const EMAIL_KIND_WORDS: Record<string, string> = {
  sign_in: "Sign-in link",
  sign_in_code: "Sign-in code",
  reset: "Password reset",
  class_invite: "Class invite",
  welcome: "Welcome",
  workspace_invite: "Workspace invitation",
  reminder: "Assignment reminder",
  access_granted: "Free access given",
  access_revoked: "Free access ended",
  owner_invite: "Added by the owner",
  digest: "Owner digest",
};

export const EMAIL_STATUS_WORDS: Record<string, string> = {
  queued: "sending",
  sent: "sent",
  delivered: "delivered",
  delayed: "delayed",
  bounced: "bounced",
  complained: "marked as spam",
  failed: "did not send",
  suppressed: "not sent, on the do-not-send list",
};

/** "Welcome, delivered, Dec 3, 2026", or "None" when nothing has been sent. */
export function lastEmailLabel(email: Person["lastEmail"]): string {
  if (!email) return "None";
  const kind = EMAIL_KIND_WORDS[email.kind] ?? "Email";
  const status = EMAIL_STATUS_WORDS[email.status] ?? email.status;
  const date = email.at ? formatWorkspaceDate(email.at) : "";
  return [kind, status, date].filter(Boolean).join(", ");
}

/** A date, or "Never" when there is none. */
export function dateOrNever(iso: string | null): string {
  return (iso && formatWorkspaceDate(iso)) || "Never";
}

/** The search box's value: one line, at most 200 characters, or "" for none. */
export function parsePeopleSearch(value: unknown): string {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== "string") return "";
  return raw
    .replace(/[\s\p{Cc}]+/gu, " ")
    .trim()
    .slice(0, 200);
}

/** The page number from the query, 1 or more. */
export function parsePeoplePage(value: unknown): number {
  const raw = Array.isArray(value) ? value[0] : value;
  const page = typeof raw === "string" && /^\d{1,6}$/.test(raw) ? Number(raw) : 1;
  return page >= 1 ? page : 1;
}
