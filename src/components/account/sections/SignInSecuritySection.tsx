import Link from "next/link";
import { connectGoogle, disconnectGoogle } from "@/app/auth/google/actions";
import { textLinkClasses } from "@/components/ui/TextLink";
import { signOutDevice, signOutOtherDevices } from "@/app/account/deviceActions";
import { readCurrentSessionId, readSignedInDevices } from "@/lib/account/devices";
import { ACCOUNT_PATH, choosePasswordPath } from "@/lib/auth/accountPaths";
import {
  canDisconnectGoogle,
  googleSignInEnabled,
  hasGoogleIdentity,
} from "@/lib/auth/googleSignIn";
import type { AccountSectionProps } from "../accountSection";
import { AccountSubBlock } from "../AccountSubBlock";
import { SignedInDevices } from "../SignedInDevices";
import { ConnectedAccounts } from "../ConnectedAccounts";

interface GoogleConnection {
  connected: boolean;
  canDisconnect: boolean;
}

/**
 * Whether Google is linked to this account, from its own identities (`getUserIdentities`). Null,
 * which hides the block, for the demo account, while the flag is off, and when they cannot be read.
 */
async function readGoogleConnection(
  { supabase }: AccountSectionProps["viewer"],
  demo: boolean,
): Promise<GoogleConnection | null> {
  if (demo || !googleSignInEnabled()) return null;
  try {
    const { data, error } = await supabase.auth.getUserIdentities();
    if (error || !data) return null;
    return {
      connected: hasGoogleIdentity(data.identities),
      canDisconnect: canDisconnectGoogle(data.identities, demo),
    };
  } catch {
    return null;
  }
}

/**
 * Sign-in and security: the password, Connected accounts (Google, #710) and the signed-in devices
 * (#705), each a sub-block (`AccountSubBlock`).
 */
export async function SignInSecuritySection({ viewer, demo }: AccountSectionProps) {
  const { supabase } = viewer;
  const google = await readGoogleConnection(viewer, demo);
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
      {google ? (
        <AccountSubBlock id="connected-accounts" title="Connected accounts">
          <ConnectedAccounts
            connected={google.connected}
            canDisconnect={google.canDisconnect}
            connectAction={connectGoogle}
            disconnectAction={disconnectGoogle}
          />
        </AccountSubBlock>
      ) : null}
      <AccountSubBlock id="devices" title="Signed-in devices">
        <SignedInDevices view={devices} endDevice={signOutDevice} endOthers={signOutOtherDevices} />
      </AccountSubBlock>
    </>
  );
}
