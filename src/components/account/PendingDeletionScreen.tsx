import { AUTH_HEADING, AUTH_SUBLINE } from "@/components/auth/AuthFrame";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";
import { deletionDayWords } from "@/lib/account/deletion";

export interface PendingDeletionScreenProps {
  deleteAfter: Date;
  cancelAction: () => Promise<void>;
  signOutAction: () => Promise<void>;
  /** The last Cancel deletion did not go through. */
  cancelFailed?: boolean;
}

/**
 * What a locked account sees (#708), after asking and at every sign-in until the day: the date,
 * and the one way back. Every other page sends a pending account here.
 */
export function PendingDeletionScreen({
  deleteAfter,
  cancelAction,
  signOutAction,
  cancelFailed = false,
}: PendingDeletionScreenProps) {
  const day = deletionDayWords(deleteAfter);
  return (
    <>
      <h1 className={AUTH_HEADING}>Your account is set to be deleted</h1>
      <p className={AUTH_SUBLINE}>This account is set to be deleted on {day}.</p>
      <p className="mb-3">
        Until then it is locked. Cancel the deletion and everything comes back as it was: your work,
        your classes and your settings.
      </p>
      <p className="mb-8 text-ink-2">
        We emailed you when you asked, and will again about 2 days before.
      </p>
      {cancelFailed ? (
        <Notice role="alert" className="mb-6">
          The deletion could not be cancelled just now. Try again.
        </Notice>
      ) : null}
      <div className="flex flex-col gap-3 sm:flex-row">
        <form action={cancelAction}>
          <Button type="submit" variant="primary" block>
            Cancel deletion
          </Button>
        </form>
        <form action={signOutAction}>
          <Button type="submit" variant="secondary" block>
            Sign out
          </Button>
        </form>
      </div>
    </>
  );
}
