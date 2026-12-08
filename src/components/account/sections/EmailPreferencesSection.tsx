import { saveEmailPreferencesAction } from "@/app/account/emailPreferencesActions";
import { ALWAYS_SENT_LINE, EMAIL_CATEGORIES, EMAIL_CATEGORY_COPY } from "@/lib/email/kinds";
import { readEmailPreferences, type EmailPreferences } from "@/lib/supabase/emailPreferences";
import type { AccountSectionProps } from "../accountSection";
import { EmailPreferencesForm } from "../EmailPreferencesForm";

/**
 * Email preferences (#707): a switch per optional category, and the line saying payment,
 * security and sign-in emails always send. The demo account sees its switches and cannot change
 * them. Every email whose switch is here carries a one-click unsubscribe link for it.
 */
export async function EmailPreferencesSection({ viewer, demo }: AccountSectionProps) {
  let preferences: EmailPreferences;
  try {
    preferences = await readEmailPreferences(viewer.supabase, viewer.userId);
  } catch (error) {
    console.error("[account] email settings did not load", {
      error: error instanceof Error ? error.message : "unknown",
    });
    return <p className="text-ink-2">Your email settings did not load. Try again in a moment.</p>;
  }
  const options = EMAIL_CATEGORIES.map((category) => ({
    category,
    ...EMAIL_CATEGORY_COPY[category],
    on: preferences[category],
  }));
  return (
    <EmailPreferencesForm
      action={saveEmailPreferencesAction}
      options={options}
      alwaysSent={ALWAYS_SENT_LINE}
      demo={demo}
    />
  );
}
