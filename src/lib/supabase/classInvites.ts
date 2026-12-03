import type { SupabaseClient } from "@supabase/supabase-js";
import { clipInviteToken } from "@/lib/classes/classes";
import { DEFAULT_CLASS_TIME_ZONE } from "@/lib/classes/timeZone";
import type { Database } from "./database.types";

type Client = SupabaseClient<Database>;

export type ResolvedInvite =
  | { status: "open"; classId: string; className: string }
  | { status: "invalid" }
  | { status: "rate_limited" }
  | { status: "unavailable" };

/**
 * Resolves an invite token with the service-role client (`resolve_class_invite` is granted to no
 * one else), counting a miss against the caller's address.
 *
 * Unlike `resolveSessionCode`, nothing is answered here without asking the database, not even a
 * token that cannot be one. An unknown, rotated and malformed token must be indistinguishable,
 * timing included (#205), and a malformed one answered locally would come back a round trip
 * sooner. The database treats all three the same: one counted miss, zero rows.
 *
 * Fails closed: a database that cannot answer has no class to join either.
 */
export async function resolveClassInvite(
  client: Client,
  token: string,
  clientIp: string | null,
): Promise<ResolvedInvite> {
  const { data, error } = await client.rpc("resolve_class_invite", {
    token: clipInviteToken(token),
    client_key: clientIp ?? undefined,
  });
  if (error) return { status: error.code === "PT429" ? "rate_limited" : "unavailable" };
  const row = data?.[0];
  if (!row) return { status: "invalid" };
  return { status: "open", classId: row.class_id, className: row.class_name };
}

export type JoinAnswer = "joined" | "instructor" | "invalid" | "rate_limited" | "unavailable";

const JOIN_ANSWERS = new Set<JoinAnswer>(["joined", "instructor", "invalid", "rate_limited"]);

/** The signed-in one-tap join, as the caller (so `auth.uid()` is who joins). */
export async function joinClass(client: Client, token: string): Promise<JoinAnswer> {
  const { data, error } = await client.rpc("join_class", { token: clipInviteToken(token) });
  if (error || typeof data !== "string" || !JOIN_ANSWERS.has(data as JoinAnswer)) {
    return "unavailable";
  }
  return data as JoinAnswer;
}

/**
 * Joining by the class code someone typed (#362), as the caller. The database forgives case,
 * spaces and hyphens, counts every try against the caller's own account, and answers as
 * `join_class` does: an unknown code and a class the caller was removed from are both `invalid`,
 * and a class they are already in is `joined`. A student may join classes in more than one
 * workspace with the one account.
 */
export async function joinClassByCode(client: Client, code: string): Promise<JoinAnswer> {
  const { data, error } = await client.rpc("join_class_by_code", { p_code: code });
  if (error || typeof data !== "string" || !JOIN_ANSWERS.has(data as JoinAnswer)) {
    return "unavailable";
  }
  return data as JoinAnswer;
}

export type LeaveAnswer = "left" | "not_member" | "unavailable";

const LEAVE_ANSWERS = new Set<LeaveAnswer>(["left", "not_member"]);

/**
 * Leaving one class (#709), as the caller: `leave_class` deletes the caller's own membership and
 * nothing else (the profile is `auth.uid()`, never sent). `not_member` when there was none to
 * delete. Anything else, a database without 20261208000500 included, is `unavailable`.
 */
export async function leaveClass(client: Client, classId: string): Promise<LeaveAnswer> {
  const { data, error } = await client.rpc("leave_class", { p_class_id: classId });
  if (error || typeof data !== "string" || !LEAVE_ANSWERS.has(data as LeaveAnswer)) {
    return "unavailable";
  }
  return data as LeaveAnswer;
}

export interface StudentClass {
  id: string;
  name: string;
  joinedAt: string;
  /** The IANA zone the class's due times are read in (#242). */
  timeZone: string;
  /**
   * The name of the workspace the class belongs to. One account can be in classes of more than
   * one workspace, so the student home says which. Null when the database sends none.
   */
  workspaceName: string | null;
  /**
   * Which of the caller's own workspaces the class is in: 1, 2, 3 ..., the same for two classes
   * of one workspace. Not the workspace's id. Null when the database sends none.
   */
  workspaceNumber: number | null;
}

/**
 * The caller's own classes: id, name, zone, workspace name and workspace number, never a token
 * or the workspace's id (`public.my_classes`).
 */
export async function myClasses(client: Client): Promise<StudentClass[] | null> {
  const { data, error } = await client.rpc("my_classes");
  if (error || !data) return null;
  return data.map((row) => ({
    id: row.class_id,
    name: row.class_name,
    joinedAt: row.joined_at,
    // Missing only while a deploy runs ahead of its migration.
    timeZone: row.time_zone || DEFAULT_CLASS_TIME_ZONE,
    // The same: the generated type says a string, the database may not have the column yet.
    workspaceName: workspaceNameOf(row.workspace_name),
    // The same again, for 20261011010000.
    workspaceNumber: workspaceNumberOf(row.workspace_number),
  }));
}

function workspaceNumberOf(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function workspaceNameOf(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return value.trim() === "" ? null : value;
}
