import { saveDisplayName, saveProfile } from "@/app/account/actions";
import { AccountNameForm } from "@/components/auth/AccountNameForm";
import { ProfileForm } from "@/components/profile/ProfileForm";
import { readAccountProfile } from "@/lib/account/profileData";
import { isTeacherRole } from "@/lib/account/profileOptions";
import {
  DEFAULT_CLASS_TIME_ZONE,
  supportedTimeZones,
  timeZoneChoices,
} from "@/lib/classes/timeZone";
import type { AccountSectionProps } from "../accountSection";
import { AccountSubBlock } from "../AccountSubBlock";

/**
 * Profile: the name the header and the class roster show (#358), then a teacher's school,
 * students and how many, and everyone's time zone (#703).
 */
export async function ProfileSection({ viewer, demo }: AccountSectionProps) {
  if (demo) {
    // Both Server Functions refuse the demo account too; this only spares forms that cannot work.
    return (
      <p className="text-ink-2">
        The demo account is shared, so its name and profile cannot be changed.
      </p>
    );
  }
  const teacher = isTeacherRole(viewer.role);
  // Null until the migration is applied, or when the read fails: the name form still works.
  const profile = await readAccountProfile(viewer.supabase, viewer.userId);
  return (
    <>
      <AccountSubBlock title="Name">
        <div className="max-w-md">
          <AccountNameForm action={saveDisplayName} name={viewer.displayName} />
        </div>
      </AccountSubBlock>
      <AccountSubBlock id="profile-details" title={teacher ? "School and time zone" : "Time zone"}>
        {profile ? (
          <div className="max-w-md">
            <ProfileForm
              action={saveProfile}
              teacher={teacher}
              profile={profile}
              zones={timeZoneChoices(
                supportedTimeZones(),
                profile.timeZone ?? DEFAULT_CLASS_TIME_ZONE,
              )}
            />
          </div>
        ) : (
          <p>{teacher ? "These" : "Your time zone"} cannot be changed just now. Try again later.</p>
        )}
      </AccountSubBlock>
    </>
  );
}
