import Link from "next/link";
import { cancelPendingEmailChange, requestEmailChange } from "@/app/account/email/actions";
import { textLinkClasses } from "@/components/ui/TextLink";
import { Notice } from "@/components/ui/Notice";
import { ACCOUNT_PATH, choosePasswordPath } from "@/lib/auth/accountPaths";
import { hasPasswordSignIn, pendingEmailChange } from "@/lib/auth/emailChange";
import type { AccountSectionProps } from "../accountSection";
import { CancelEmailChangeForm } from "../CancelEmailChangeForm";
import { EmailChangeForm } from "../EmailChangeForm";
import { EmailChangeResult } from "../EmailChangeResult";

/** The account as Supabase Auth has it, or null when it cannot say: the page still draws. */
async function readAccount(viewer: AccountSectionProps["viewer"]) {
  try {
    return (await viewer.supabase.auth.getUser()).data.user;
  } catch {
    return null;
  }
}

/**
 * Email: the address the person signs in with, and changing it (#704). A change is confirmed from
 * both addresses; while it waits the section says so and offers Cancel instead of the form.
 */
export async function EmailSection({ viewer, demo }: AccountSectionProps) {
  const current = (
    <p className="mb-4 text-ink-2">
      You sign in with <span className="font-medium break-words text-ink-1">{viewer.email}</span>.
    </p>
  );
  if (demo) {
    // `requestEmailChange` refuses the demo account too; this only spares a form that cannot work.
    return (
      <>
        {current}
        <p className="text-ink-2">
          The demo account is shared, so its sign-in email cannot be changed.
        </p>
      </>
    );
  }

  const user = await readAccount(viewer);
  const pending = user ? pendingEmailChange(user) : null;
  const hasPassword = user ? hasPasswordSignIn(user) : true;

  return (
    <>
      <EmailChangeResult />
      {current}
      {pending ? (
        <div className="flex max-w-md flex-col gap-4">
          <Notice title="Waiting for confirmation from both addresses" live={false}>
            <p className="break-words">
              We sent a link to {viewer.email} and to {pending}. Your sign-in email changes once
              both are opened. The links expire in an hour.
            </p>
          </Notice>
          <CancelEmailChangeForm action={cancelPendingEmailChange} />
        </div>
      ) : hasPassword ? (
        <div className="max-w-md">
          <p className="mb-4 text-ink-2">
            To change it, enter the new address and your current password. We send a link to both
            addresses, and the change happens once both are opened.
          </p>
          <EmailChangeForm action={requestEmailChange} />
        </div>
      ) : (
        <>
          <p className="mb-3 text-ink-2">
            Set a password first. Changing your sign-in email asks for it.
          </p>
          <Link href={choosePasswordPath(ACCOUNT_PATH)} className={textLinkClasses()}>
            Choose a password
          </Link>
        </>
      )}
    </>
  );
}
