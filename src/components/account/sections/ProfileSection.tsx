import { saveDisplayName } from "@/app/account/actions";
import { AccountNameForm } from "@/components/auth/AccountNameForm";
import type { AccountSectionProps } from "../accountSection";

/** Profile: the name the header and the class roster show (#358). */
export function ProfileSection({ viewer, demo }: AccountSectionProps) {
  if (demo) {
    // `saveDisplayName` refuses the demo account too; this only spares a form that cannot work.
    return <p className="text-ink-2">The demo account is shared, so its name cannot be changed.</p>;
  }
  return (
    <div className="max-w-md">
      <AccountNameForm action={saveDisplayName} name={viewer.displayName} />
    </div>
  );
}
