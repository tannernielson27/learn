/**
 * A person's history on the People page (#688): each row of `owner_person_history` as a plain
 * sentence. Pure: no React, no Next, no Supabase. Owner-only words.
 */
import type { HistoryRow } from "@/lib/supabase/ownerActions";
import { EMAIL_KIND_WORDS, EMAIL_STATUS_WORDS, roleLabel, type Person } from "./people";
import type { HistoryEntry } from "./personActionState";

const BY: Record<string, string> = {
  owner: "by the owner",
  teacher: "by a teacher",
  student: "by a student",
  system: "by the system",
};

function by(kind: string): string {
  return BY[kind] ?? BY.system;
}

function role(value: unknown): string {
  return typeof value === "string" && ["instructor", "admin", "student"].includes(value)
    ? roleLabel(value as Person["role"])
    : "no role";
}

function sentence(text: string): string {
  const trimmed = text.trim();
  const capital = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  return /[.!?]$/.test(capital) ? capital : `${capital}.`;
}

function emailText(row: HistoryRow): string {
  const kind = EMAIL_KIND_WORDS[row.action];
  const status = (row.status && EMAIL_STATUS_WORDS[row.status]) || row.status || "";
  const sentBy = row.actorKind === "system" ? "" : `sent ${by(row.actorKind)}`;
  return [kind ? `${kind} email` : "Email", status, sentBy].filter(Boolean).join(", ");
}

function auditText(row: HistoryRow): string {
  const d = row.detail;
  switch (row.action) {
    case "owner_add_person":
      return d.destination === "own_workspace_free"
        ? "Added by the owner as a teacher with their own workspace and free access"
        : "Added by the owner as a teacher in the shared LeaRN workspace";
    case "owner_set_role":
    case "role_changed":
      return `Role changed from ${role(d.from_role)} to ${role(d.to_role)} ${by(row.actorKind)}`;
    case "owner_remove_from_shared_workspace":
      return "Removed from the shared workspace by the owner, into an empty workspace of their own, and signed out everywhere";
    case "workspace_member_removed":
      return `Removed from their workspace ${by(row.actorKind)}, into an empty workspace of their own`;
    case "workspace_moved":
      return `Moved to another workspace ${by(row.actorKind)}`;
    case "workspace_invite_accepted":
      return "Accepted an invitation to a workspace";
    case "owner_clear_suppression":
      return "Taken off the do-not-send list by the owner";
    case "owner_send_sign_in_link":
      return "The owner sent a sign-in link";
    case "owner_send_password_reset":
      return "The owner sent a password reset";
    case "owner_resend_invite":
      return "The owner sent the invitation again";
    default:
      return `${row.action.replace(/_/g, " ")} ${by(row.actorKind)}`;
  }
}

/** Every row as a sentence, in the order given (the database's: newest first). */
export function describeHistory(rows: readonly HistoryRow[]): HistoryEntry[] {
  return rows.map((row) => ({
    at: row.at,
    text: sentence(row.source === "email" ? emailText(row) : auditText(row)),
  }));
}
