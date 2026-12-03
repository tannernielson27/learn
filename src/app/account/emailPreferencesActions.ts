"use server";

import { redirect } from "next/navigation";
import type { EmailPreferencesState } from "@/components/account/EmailPreferencesForm";
import { ACCOUNT_PATH } from "@/lib/auth/accountPaths";
import { readDemoAccount } from "@/lib/auth/demoAccount";
import { readViewer } from "@/lib/classes/viewer";
import { EMAIL_CATEGORIES } from "@/lib/email/kinds";
import { DEMO_EMAIL_PREFERENCES_FIXED } from "@/lib/emailPreferences/copy";
import { saveEmailPreferences, type EmailPreferences } from "@/lib/supabase/emailPreferences";

const NOT_SAVED = "Your email settings could not be saved just now. Try again.";

/**
 * Saves the signed-in person's email switches (#707). The row is the session's own, through their
 * own client: RLS (own row only) and the column grants are the boundary, and nothing the form
 * carries chooses whose row it is. A box that is not ticked is off; a name the form should not
 * have is ignored. The demo account is refused here as well as on the page.
 */
export async function saveEmailPreferencesAction(
  _previous: EmailPreferencesState,
  formData: FormData,
): Promise<EmailPreferencesState> {
  const viewer = await readViewer();
  if (viewer.status === "signed_out") {
    redirect(`/sign-in?next=${encodeURIComponent(ACCOUNT_PATH)}`);
  }
  if (readDemoAccount()?.email === viewer.email.toLowerCase()) {
    return { status: "error", error: DEMO_EMAIL_PREFERENCES_FIXED };
  }

  const preferences = Object.fromEntries(
    EMAIL_CATEGORIES.map((category) => [category, formData.get(category) === "on"]),
  ) as unknown as EmailPreferences;
  try {
    await saveEmailPreferences(viewer.supabase, viewer.userId, preferences);
  } catch (error) {
    console.error("[account] email settings were not saved", {
      error: error instanceof Error ? error.message : "unknown",
    });
    return { status: "error", error: NOT_SAVED };
  }
  return { status: "saved", on: EMAIL_CATEGORIES.filter((category) => preferences[category]) };
}
