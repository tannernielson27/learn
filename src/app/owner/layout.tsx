import type { Metadata } from "next";
import Link from "next/link";
import { SignedInAs } from "@/components/auth/SignedInAs";
import { WordmarkMark, wordmarkClasses } from "@/components/site/Wordmark";
import { AccountMenu, MENU_ITEM_CLASSES } from "@/components/ui/AccountMenu";
import { AppShell } from "@/components/ui/AppShell";
import { ACCOUNT_PATH } from "@/lib/auth/accountPaths";
import { shownName } from "@/lib/auth/displayName";
import { LIBRARY_PATH } from "@/lib/authoring/teacherNav";
import { readViewer } from "@/lib/classes/viewer";
import { requireOwner } from "@/lib/owner/gate";
import { accountInitials } from "@/lib/ui/initials";
import { signOut } from "../author/actions";

// Never indexed, never cached: the pages hold every account's address.
export const metadata: Metadata = { robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/**
 * The owner's pages (#687, ADR 0021). Anyone who is not a platform owner gets the app's ordinary
 * not-found page, so nothing says these exist. A layout does not stop the page under it from
 * rendering, so every page checks again (`requireOwner`), and every Server Function checks for a
 * recent sign-in (`requireRecentOwner`).
 */
export default async function OwnerLayout({ children }: LayoutProps<"/owner">) {
  await requireOwner();
  const viewer = await readViewer();
  const name = viewer.status === "signed_in" ? shownName(viewer) : "";

  return (
    <AppShell
      homeHref={LIBRARY_PATH}
      width="wide"
      brand={
        <Link href={LIBRARY_PATH} className={wordmarkClasses()}>
          <WordmarkMark />
        </Link>
      }
      account={
        viewer.status === "signed_in" ? (
          <AccountMenu
            name={name}
            identity={<SignedInAs displayName={viewer.displayName} email={viewer.email} />}
            initials={accountInitials(name)}
            signOut={signOut}
            links={
              <>
                <Link href={LIBRARY_PATH} className={MENU_ITEM_CLASSES}>
                  Library
                </Link>
                <Link href={ACCOUNT_PATH} className={MENU_ITEM_CLASSES}>
                  Account
                </Link>
              </>
            }
          />
        ) : null
      }
    >
      {children}
    </AppShell>
  );
}
