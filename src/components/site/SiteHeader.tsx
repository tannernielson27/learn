import Link from "next/link";
import { PRICING_PATH } from "@/lib/site/links";
import { SignedOutOnly } from "./VisitorEntry";
import { Wordmark } from "./Wordmark";
import { NO_EMPTY_PREFETCH } from "@/components/ui/linkPrefetch";

const LINK =
  "tap-target inline-flex items-center rounded-md px-3 text-sm font-semibold text-ink-2 " +
  "transition-colors duration-fast hover:bg-surface-2 hover:text-ink-1";

export interface SiteHeaderProps {
  /**
   * Whether to offer Sign in. Inside the landing page's `VisitorEntryProvider` it also goes once
   * the visitor is known to be signed in, whose own home is then the page's first action; every
   * other page has no provider and always offers it.
   */
  signIn?: boolean;
}

/**
 * The bar across every public page (#522, restyled for #563): the LeaRN wordmark home on the
 * left, Pricing and Sign in on the right, over a hairline. Not the signed-in app's `AppShell`,
 * which keeps its own look.
 */
export function SiteHeader({ signIn = true }: SiteHeaderProps) {
  return (
    <header className="border-b border-line">
      <div className="mx-auto flex h-16 w-full max-w-site items-center justify-between gap-4 px-4 sm:px-6 lg:px-10">
        <Wordmark />
        <nav aria-label="Site">
          <ul className="flex items-center gap-1">
            <li>
              <Link href={PRICING_PATH} className={LINK}>
                Pricing
              </Link>
            </li>
            {signIn ? (
              <SignedOutOnly>
                <li>
                  <Link prefetch={NO_EMPTY_PREFETCH} href="/sign-in" className={LINK}>
                    Sign in
                  </Link>
                </li>
              </SignedOutOnly>
            ) : null}
          </ul>
        </nav>
      </div>
    </header>
  );
}
