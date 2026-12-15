"use client";

import Link from "next/link";
import { buttonClasses } from "@/components/ui/Button";
import { SIGN_UP_PATH } from "@/lib/auth/accountPaths";
import { useVisitorEntry } from "./VisitorEntry";

/**
 * Pricing's one action and what it commits to, together: on a phone both sit in the first screen
 * (#522, #667). The action is the landing page's own (`landingEntry`), so a signed-in teacher is
 * offered their quizzes, which commits to nothing; only the free trial button carries its terms.
 * Drawn in the browser so the page around it can be prerendered (2026-12 compute pass).
 */
export function PricingAction({ trialTerms }: { trialTerms: string }) {
  const entry = useVisitorEntry();
  const isTrial = entry.href === SIGN_UP_PATH;
  return (
    <div>
      <Link
        href={entry.href}
        aria-describedby={isTrial ? "trial-terms" : undefined}
        className={buttonClasses({ variant: "primary", size: "lg", block: true })}
      >
        {entry.label}
      </Link>
      {isTrial ? (
        <p id="trial-terms" className="mt-3 text-sm leading-relaxed text-ink-2">
          {trialTerms}
        </p>
      ) : null}
    </div>
  );
}
