"use client";

import Link from "next/link";
import { useActionState, useEffect, useId, useRef } from "react";
import { FormError } from "@/components/auth/FormError";
import { ProfileFields } from "@/components/profile/ProfileFields";
import { Button } from "@/components/ui/Button";
import { textLinkClasses } from "@/components/ui/TextLink";
import { ACCOUNT_PATH } from "@/lib/auth/accountPaths";
import type { AccountProfile, ProfileFormState } from "@/lib/account/profileOptions";

export interface ProfilePromptProps {
  /** `answerProfilePrompt`: Save or Skip, either way never asked again. */
  action: (state: ProfileFormState, formData: FormData) => Promise<ProfileFormState>;
  profile: AccountProfile;
  zones: readonly string[];
}

const INITIAL: ProfileFormState = { status: "idle" };
/** The Profile section of the account page, where these can be changed later. */
const PROFILE_HREF = `${ACCOUNT_PATH}#profile`;

/**
 * The one question a new teacher is asked after sign-up (#703), on the library once the welcome
 * has closed: school, students, how many and time zone, every one optional, with Skip beside
 * Save. Either answer closes it for good; the card then says where to change them, and takes the
 * focus so a keyboard is not left on a button that has gone.
 */
export function ProfilePrompt({ action, profile, zones }: ProfilePromptProps) {
  const [state, formAction, pending] = useActionState(action, INITIAL);
  const headingId = useId();
  const done = useRef<HTMLParagraphElement>(null);
  const closed = state.status === "saved" || state.status === "skipped";
  const error = state.status === "error" ? state : null;

  useEffect(() => {
    if (closed) done.current?.focus();
  }, [closed]);

  return (
    <section
      aria-labelledby={headingId}
      className="mb-8 rounded-md border border-line bg-surface-1 px-4 py-4 sm:px-6"
    >
      <h2 id={headingId} className="font-read text-xl text-ink-1">
        About your teaching
      </h2>
      {closed ? (
        <p ref={done} tabIndex={-1} className="mt-2 text-ink-2 outline-none">
          {state.status === "saved" ? "Saved." : "Skipped."} You can change these any time in{" "}
          <Link href={PROFILE_HREF} className={textLinkClasses()}>
            your account
          </Link>
          .
        </p>
      ) : (
        <>
          <p className="mt-1 mb-4 max-w-prose text-ink-2">
            All optional, and only you see them. We ask once.
          </p>
          <form action={formAction} className="flex flex-col gap-4 sm:max-w-md">
            <ProfileFields teacher profile={profile} zones={zones} error={error} />
            {error && error.field === null ? <FormError>{error.error}</FormError> : null}
            <div className="flex flex-wrap gap-3">
              <Button type="submit" name="intent" value="save" variant="primary" busy={pending}>
                Save
              </Button>
              <Button type="submit" name="intent" value="skip" variant="secondary" busy={pending}>
                Skip
              </Button>
            </div>
          </form>
        </>
      )}
    </section>
  );
}
