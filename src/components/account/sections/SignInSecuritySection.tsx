import Link from "next/link";
import { textLinkClasses } from "@/components/ui/TextLink";
import { signOutDevice, signOutOtherDevices } from "@/app/account/deviceActions";
import { readCurrentSessionId, readSignedInDevices } from "@/lib/account/devices";
import { ACCOUNT_PATH, choosePasswordPath } from "@/lib/auth/accountPaths";
import type { AccountSectionProps } from "../accountSection";
import { AccountSubBlock } from "../AccountSubBlock";
import { SignedInDevices } from "../SignedInDevices";

/**
 * Sign-in and security: the password, and the signed-in devices (#705). Google sign-in joins as
 * one more sub-block (`AccountSubBlock`) in this file.
 */
export async function SignInSecuritySection({ viewer, demo }: AccountSectionProps) {
  const { supabase } = viewer;
  // The shared demo account reads nothing: it sees one line that it is shared.
  const devices = await readSignedInDevices({
    isDemo: demo,
    currentSessionId: demo ? null : await readCurrentSessionId(() => supabase.auth.getClaims()),
    listSessions: () => supabase.rpc("list_my_sessions"),
  });

  return (
    <>
      <AccountSubBlock id="password" title="Password">
        {demo ? (
          <p>The demo account is shared, so its password cannot be changed.</p>
        ) : (
          <>
            <p className="mb-3">Changing it signs out your other devices.</p>
            <Link href={choosePasswordPath(ACCOUNT_PATH)} className={textLinkClasses()}>
              Change your password
            </Link>
          </>
        )}
      </AccountSubBlock>
      <AccountSubBlock id="devices" title="Signed-in devices">
        <SignedInDevices view={devices} endDevice={signOutDevice} endOthers={signOutOtherDevices} />
      </AccountSubBlock>
    </>
  );
}
