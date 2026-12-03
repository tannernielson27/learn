"use server";

import { parseProfileForm } from "@/lib/account/profile";
import { writeOwnProfile } from "@/lib/account/profileData";
import type { ProfileFormState } from "@/lib/account/profileOptions";
import { readDemoAccount } from "@/lib/auth/demoAccount";
import { requireAuthor } from "@/lib/authoring/session";

const DEMO_PROFILE_FIXED = "The demo account is shared, so its profile cannot be changed.";
const PROFILE_NOT_SAVED = "Your answers could not be saved just now. Try again, or skip.";

/**
 * Answers the one-time question a teacher sees after sign-up (#703): Save writes the school,
 * program type, student count and time zone, Skip writes none of them, and both stamp
 * `profile_prompted_at`, so it is never asked again on any device. Teacher-only through
 * `requireAuthor`; the row is the caller's own (RLS and the column grant).
 *
 * The library is not revalidated: the card stays where it was to say what happened, and is gone
 * the next time the page loads. A Skip whose stamp fails still closes; the worst case is that the
 * question shows once more.
 */
export async function answerProfilePrompt(
  _previous: ProfileFormState,
  formData: FormData,
): Promise<ProfileFormState> {
  const { supabase, userId, email } = await requireAuthor("/author");
  const asked = { profile_prompted_at: new Date().toISOString() };

  if (formData.get("intent") === "skip") {
    await writeOwnProfile(supabase, userId, asked);
    return { status: "skipped" };
  }
  if (readDemoAccount()?.email === email.toLowerCase()) {
    return { status: "error", error: DEMO_PROFILE_FIXED, field: null };
  }

  const parsed = parseProfileForm(formData, { teacher: true });
  if (!parsed.ok) return { status: "error", error: parsed.error, field: parsed.field };

  if (!(await writeOwnProfile(supabase, userId, { ...parsed.update, ...asked }))) {
    return { status: "error", error: PROFILE_NOT_SAVED, field: null };
  }
  return { status: "saved" };
}
