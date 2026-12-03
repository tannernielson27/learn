import Link from "next/link";
import { LegalLinks } from "@/components/site/SiteFooter";
import { Wordmark } from "@/components/site/Wordmark";
import { SECTION_HEADING_CLASSES } from "@/components/ui/PageHeader";
import { textLinkClasses } from "@/components/ui/TextLink";
import type { LandingLink } from "@/lib/auth/landing";
import type { RenderedAccountSection } from "./accountSection";
import { AccountNav } from "./AccountNav";

export interface AccountSettingsProps {
  email: string;
  sections: readonly RenderedAccountSection[];
  /** The way to the person's own home: their quizzes, or their classes. */
  home: LandingLink;
  /** False for the gallery, whose own layout holds the page's one main. */
  landmark?: boolean;
}

/**
 * The account page's frame (#702): the wordmark, the page's h1, then the sections stacked on a
 * phone, with the side navigation beside them from 1024px. The home link and the terms close it.
 */
export function AccountSettings({ email, sections, home, landmark = true }: AccountSettingsProps) {
  const Main = landmark ? "main" : "div";
  return (
    <Main className="mx-auto w-full max-w-wide flex-1 px-4 pt-10 pb-12 sm:px-6 sm:pt-14 lg:px-10">
      <p className="mb-8 sm:mb-10">
        <Wordmark />
      </p>
      <div className="border-t border-rule-strong pt-6">
        <h1 className="display-section mb-3 break-words">Your account</h1>
        <p className="mb-10 break-words text-ink-2">Signed in as {email}.</p>
      </div>
      <div className="lg:grid lg:grid-cols-[13rem_minmax(0,1fr)] lg:gap-12">
        <AccountNav sections={sections} className="hidden lg:block" />
        <div className="max-w-reading min-w-0">
          {sections.map((section) => (
            <section
              key={section.id}
              id={section.id}
              aria-labelledby={`${section.id}-heading`}
              className="scroll-mt-8 border-t border-line pt-6 pb-10"
            >
              <h2 id={`${section.id}-heading`} className={`mb-4 ${SECTION_HEADING_CLASSES}`}>
                {section.title}
              </h2>
              <div>{section.body}</div>
            </section>
          ))}
          <p className="border-t border-line pt-6">
            <Link href={home.href} className={textLinkClasses()}>
              {home.label}
            </Link>
          </p>
          {/* #522: the account page has no site footer, so the terms and contact are one line. */}
          <LegalLinks className="mt-8 border-t border-line pt-4 text-ink-2" />
        </div>
      </div>
    </Main>
  );
}
