"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import type { AccountNameState } from "@/components/auth/AccountNameForm";
import { ACCOUNT_PATH } from "@/lib/auth/accountPaths";
import { readDemoAccount } from "@/lib/auth/demoAccount";
import { parseAccountName } from "@/lib/auth/displayName";
import { isUuid } from "@/lib/authoring/ids";
import { readViewer } from "@/lib/classes/viewer";
import { parseProfileForm } from "@/lib/account/profile";
import { writeOwnProfile } from "@/lib/account/profileData";
import { isTeacherRole, type ProfileFormState } from "@/lib/account/profileOptions";
import { LEAVE_CLASS_DEMO, LEAVE_CLASS_FAILED, leaveClassOutcome } from "@/lib/classes/yourClasses";
import { leaveClass } from "@/lib/supabase/classInvites";
import type { ConfirmOutcome } from "@/components/classes/ConfirmSubmit";

const DEMO_NAME_FIXED = "The demo account is shared, so its name cannot be changed.";
const NAME_NOT_SAVED = "Your name could not be saved just now. Try again.";
const DEMO_PROFILE_FIXED = "The demo account is shared, so its profile cannot be changed.";
const PROFILE_NOT_SAVED = "Your profile could not be saved just now. Try again.";

/**
 * Saves the signed-in person's name (#358). The row is the session's own, through their own
 * client: RLS ("users rename themselves") and the column grant (`update (display_name)`) are the
 * boundary, and nothing the form carries chooses whose row it is.
 */
export async function saveDisplayName(
  _previous: AccountNameState,
  formData: FormData,
): Promise<AccountNameState> {
  const viewer = await readViewer();
  if (viewer.status === "signed_out") {
    redirect(`/sign-in?next=${encodeURIComponent(ACCOUNT_PATH)}`);
  }
  // Everyone who taps "Use the demo account" shares it, and sees whatever one of them typed.
  if (readDemoAccount()?.email === viewer.email.toLowerCase()) {
    return { status: "error", error: DEMO_NAME_FIXED };
  }

  const name = parseAccountName(formData.get("displayName"));
  if (!name.ok) return { status: "error", error: name.error };

  const { data, error } = await viewer.supabase
    .from("profiles")
    .update({ display_name: name.name })
    .eq("id", viewer.userId)
    .select("id");
  if (error || data?.length !== 1) {
    const { status, code } = (error ?? {}) as { status?: number; code?: string };
    // Never the name: what someone calls themselves is not the log's business.
    console.error("[account] the name was not saved", { status, code, rows: data?.length ?? 0 });
    return { status: "error", error: NAME_NOT_SAVED };
  }

  // The header reads the name on every page; this page reads it again too.
  refresh();
  return { status: "saved", name: name.name };
}

/**
 * Saves the signed-in person's profile fields (#703): a teacher's school, program type and
 * student count, and everyone's time zone. Like the name, the row is the session's own: RLS and
 * the column grant are the boundary. The role decides which fields are read at all, so a
 * student's save never names the school columns, whatever the form carries.
 */
export async function saveProfile(
  _previous: ProfileFormState,
  formData: FormData,
): Promise<ProfileFormState> {
  const viewer = await readViewer();
  if (viewer.status === "signed_out") {
    redirect(`/sign-in?next=${encodeURIComponent(ACCOUNT_PATH)}`);
  }
  if (readDemoAccount()?.email === viewer.email.toLowerCase()) {
    return { status: "error", error: DEMO_PROFILE_FIXED, field: null };
  }

  const parsed = parseProfileForm(formData, { teacher: isTeacherRole(viewer.role) });
  if (!parsed.ok) return { status: "error", error: parsed.error, field: parsed.field };

  if (!(await writeOwnProfile(viewer.supabase, viewer.userId, parsed.update))) {
    return { status: "error", error: PROFILE_NOT_SAVED, field: null };
  }
  refresh();
  return { status: "saved" };
}

/**
 * A student leaves one of their classes (#709), bound to the class's id by "Your classes". The
 * database deletes the caller's own membership only (`leave_class` reads auth.uid()), so nothing
 * here chooses whose. The role and the demo account are checked again: the section only decides
 * what is drawn.
 */
export async function leaveClassAction(classId: string): Promise<ConfirmOutcome> {
  const viewer = await readViewer();
  if (viewer.status === "signed_out") {
    redirect(`/sign-in?next=${encodeURIComponent(ACCOUNT_PATH)}`);
  }
  // Everyone who taps "Use the demo account" shares its classes.
  if (readDemoAccount()?.email === viewer.email.toLowerCase()) {
    return { ok: false, message: LEAVE_CLASS_DEMO };
  }
  if (viewer.role !== "student" || !isUuid(classId)) {
    return { ok: false, message: LEAVE_CLASS_FAILED };
  }

  const answer = await leaveClass(viewer.supabase, classId);
  const outcome = leaveClassOutcome(answer);
  if (!outcome.ok) {
    // The class id only: which classes someone is in is not the log's business beyond that.
    console.error("[account] a class could not be left", { classId });
    return outcome;
  }
  // The list, the student home and the header all read the classes again.
  refresh();
  return outcome;
}
