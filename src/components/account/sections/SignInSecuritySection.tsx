import Link from "next/link";
import { textLinkClasses } from "@/components/ui/TextLink";
import { ACCOUNT_PATH, choosePasswordPath } from "@/lib/auth/accountPaths";
import type { AccountSectionProps } from "../accountSection";
import { AccountSubBlock } from "../AccountSubBlock";

/**
 * Sign-in and security: the password today. Devices and Google sign-in join as sub-blocks
 * (`AccountSubBlock`), each one more block in this file.
 */
export function SignInSecuritySection({ demo }: AccountSectionProps) {
  return (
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
  );
}
