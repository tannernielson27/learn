import { SignedInAs } from "@/components/auth/SignedInAs";
import { BillingBanner } from "@/components/billing/BillingBanner";
import { GuardedLink, LeaveGuardProvider } from "@/components/authoring/LeaveGuard";
import { TeacherNav } from "@/components/authoring/TeacherNav";
import { WordmarkMark, wordmarkClasses } from "@/components/site/Wordmark";
import { AccountMenu, MENU_ITEM_CLASSES } from "@/components/ui/AccountMenu";
import { AppShell } from "@/components/ui/AppShell";
import { textLinkClasses } from "@/components/ui/TextLink";
import { ACCOUNT_PATH } from "@/lib/auth/accountPaths";
import { shownName } from "@/lib/auth/displayName";
import { readVerifiedClaims } from "@/lib/auth/verifiedProfile";
import { readBillingBanner } from "@/lib/billing/requestAccess";
import { readViewer } from "@/lib/classes/viewer";
import { isPlatformOwnerViewer } from "@/lib/owner/gate";
import { OWNER_PEOPLE_PATH } from "@/lib/owner/paths";
import { accountInitials } from "@/lib/ui/initials";
import { signOut } from "./actions";

export default async function AuthorLayout({ children }: LayoutProps<"/author">) {
  // #687: the People page is for platform owners only, so only they are shown the way to it. The
  // page checks again for itself; this only decides whether to draw the link. It needs only the
  // verified user id, so it starts beside the profile read (compute pass 2026-12).
  const { userId } = await readVerifiedClaims();
  const ownerRead = userId ? isPlatformOwnerViewer(userId) : Promise.resolve(false);
  const viewer = await readViewer();
  const signedIn = viewer.status === "signed_in";
  // The navigation is a teacher's. /author/no-access is drawn for an account that is not one yet.
  const teaches = signedIn && (viewer.role === "instructor" || viewer.role === "admin");
  const name = signedIn ? shownName(viewer) : "";
  // #522: a teacher's billing state, read once for the request and shared with the workspace
  // page's Billing section. Nothing is read for anyone else, and nothing without Stripe set up.
  const [banner, ownerAnswer] = await Promise.all([
    teaches ? readBillingBanner(viewer.supabase) : null,
    ownerRead,
  ]);
  const owner = signedIn && ownerAnswer;

  return (
    // The header's links ask the page first, so leaving unsaved work (in the case study builder)
    // asks just as its own way back does.
    <LeaveGuardProvider>
      {/* Wide, so the library's rail, the quiz page and the editor's two panes have room; a page
          that reads as one column wraps itself in ReadingWidth (PLAN §6). */}
      <AppShell
        homeHref="/author"
        width="wide"
        brand={
          <GuardedLink href="/author" className={wordmarkClasses()}>
            <WordmarkMark />
          </GuardedLink>
        }
        nav={teaches ? <TeacherNav /> : null}
        notice={<BillingBanner banner={banner} />}
        account={
          signedIn ? (
            // The bar shows only the initials; the name and email are inside (docs/04 §11).
            <AccountMenu
              name={name}
              identity={<SignedInAs displayName={viewer.displayName} email={viewer.email} />}
              initials={accountInitials(name)}
              signOut={signOut}
              links={
                <>
                  {/* #358: the name, and the way to the password, are both on /account. */}
                  <GuardedLink href={ACCOUNT_PATH} className={MENU_ITEM_CLASSES}>
                    Account
                  </GuardedLink>
                  {owner ? (
                    <GuardedLink href={OWNER_PEOPLE_PATH} className={MENU_ITEM_CLASSES}>
                      People
                    </GuardedLink>
                  ) : null}
                  {/* #269: the guides are public pages outside /author. */}
                  <GuardedLink href="/help" className={MENU_ITEM_CLASSES}>
                    Help
                  </GuardedLink>
                </>
              }
            />
          ) : (
            // #269: the guides are public, so a viewer who is not signed in (or not yet a teacher,
            // on /author/no-access) still has the way to them that the menu gives everyone else.
            <GuardedLink href="/help" className={textLinkClasses({ size: "sm" })}>
              Help
            </GuardedLink>
          )
        }
      >
        {children}
      </AppShell>
    </LeaveGuardProvider>
  );
}
