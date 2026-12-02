"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef } from "react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { textLinkClasses } from "@/components/ui/TextLink";
import { CONFIRM_KEY_BUTTON_ID, VARIANT_WORDS } from "@/lib/authoring/variant";
import { FieldError } from "./FieldError";

export type ConfirmKeyState =
  { status: "idle" } | { status: "confirmed" } | { status: "error"; error: string };

/** A question this one links to, by its page and the first words of its stem. */
export interface LinkedQuestion {
  href: string;
  label: string;
}

export interface VariantPanelProps {
  /**
   * The question's key was written by the AI and waits for the teacher (ADR 0018 rule 3). With
   * `confirm`, the button that confirms it; without one (an archived question), only the mark.
   */
  unconfirmed: boolean;
  confirm?: (state: ConfirmKeyState) => Promise<ConfirmKeyState>;
  /** A variant: the question it was written from, or null once that question is gone. */
  writtenFrom?: LinkedQuestion | null;
  /** The variant repeats too much of its original's stem: a warning, never a refusal. */
  veryClose?: boolean;
  /** The variants written from this question that the teacher can open. */
  variants?: readonly LinkedQuestion[];
}

const INITIAL: ConfirmKeyState = { status: "idle" };

/**
 * What the question page says about a variant (#623, ADR 0018 rules 3 and 4): Answer key not
 * confirmed with its one Confirm answer key button, where it was written from, and Very close to
 * the original; and on a question variants were written from, which ones. Author-only, as every
 * author page is; the marks never reach a student (rule 5).
 */
export function VariantPanel({
  unconfirmed,
  confirm,
  writtenFrom,
  veryClose = false,
  variants = [],
}: VariantPanelProps) {
  const isVariant = writtenFrom !== undefined;
  if (!unconfirmed && !isVariant && variants.length === 0) return null;
  return (
    <section
      aria-label="Variant"
      className="mb-6 flex max-w-reading flex-col gap-3 rounded-md border border-line bg-surface-1 p-4"
    >
      {isVariant || unconfirmed ? (
        <div className="flex flex-wrap items-center gap-2">
          {unconfirmed ? <Badge tone="accent">{VARIANT_WORDS.unconfirmed}</Badge> : null}
          {veryClose ? <Badge>{VARIANT_WORDS.veryClose}</Badge> : null}
          {isVariant ? <Badge>Drafted with AI</Badge> : null}
        </div>
      ) : null}
      {isVariant ? (
        <p className="text-sm text-ink-1">
          {writtenFrom ? (
            <>
              Written from{" "}
              <Link href={writtenFrom.href} className={textLinkClasses({ size: "sm" })}>
                {writtenFrom.label}
              </Link>
            </>
          ) : (
            "Written from a question that has since been deleted."
          )}
        </p>
      ) : null}
      {veryClose ? (
        <p className="text-sm text-ink-2">
          Its stem repeats much of the original&apos;s. Change the client or the presentation so it
          tests the idea again rather than the memory of the question.
        </p>
      ) : null}
      {unconfirmed || confirm ? <ConfirmKey unconfirmed={unconfirmed} confirm={confirm} /> : null}
      {variants.length > 0 ? (
        <div className="flex flex-col gap-1">
          <p className="text-sm font-medium text-ink-1">Variants written from this question</p>
          <ul className="flex flex-col gap-1">
            {variants.map((variant) => (
              <li key={variant.href}>
                <Link href={variant.href} className={textLinkClasses({ size: "sm" })}>
                  {variant.label}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

function ConfirmKey({
  unconfirmed,
  confirm,
}: {
  unconfirmed: boolean;
  confirm?: VariantPanelProps["confirm"];
}) {
  const [state, formAction, pending] = useActionState(
    confirm ?? (async (current: ConfirmKeyState) => current),
    INITIAL,
  );
  const said = useRef<HTMLParagraphElement>(null);
  const alertRef = useRef<HTMLParagraphElement>(null);
  // The button goes once the page comes back with the key confirmed, so focus moves to the words
  // that say so; the action's answer and the page's may arrive in either order.
  useEffect(() => {
    if (state.status === "confirmed") said.current?.focus();
    if (state.status === "error") alertRef.current?.focus();
  }, [state, unconfirmed]);

  if (!unconfirmed) {
    return state.status === "confirmed" ? (
      <p ref={said} role="status" tabIndex={-1} className="text-sm text-ink-1">
        Answer key confirmed. It is yours now, and the question can be published.
      </p>
    ) : null;
  }
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-ink-1">
        Claude wrote this question and its answer key. Check that exactly the keyed answers are
        correct, then confirm the key. It cannot be published until you do.
      </p>
      {confirm ? (
        <form action={formAction}>
          <Button id={CONFIRM_KEY_BUTTON_ID} type="submit" size="sm" disabled={pending}>
            {pending ? VARIANT_WORDS.confirming : VARIANT_WORDS.confirm}
          </Button>
        </form>
      ) : null}
      {state.status === "error" ? (
        <FieldError ref={alertRef} role="alert" tabIndex={-1}>
          {state.error}
        </FieldError>
      ) : null}
    </div>
  );
}
