"use client";

import { useActionState } from "react";
import { FormError } from "@/components/auth/FormError";
import { Button } from "@/components/ui/Button";
import type { AccountProfile, ProfileFormState } from "@/lib/account/profileOptions";
import { ProfileFields } from "./ProfileFields";

export interface ProfileFormProps {
  action: (state: ProfileFormState, formData: FormData) => Promise<ProfileFormState>;
  /** A teacher's form holds the school fields; anyone else's, the time zone alone. */
  teacher: boolean;
  profile: AccountProfile;
  zones: readonly string[];
}

const INITIAL: ProfileFormState = { status: "idle" };

/**
 * The profile fields on the account page (#703). The form stays put; a line says it saved, a
 * field's refusal sits under that field, and one that names no field is an alert above Save.
 */
export function ProfileForm({ action, teacher, profile, zones }: ProfileFormProps) {
  const [state, formAction, pending] = useActionState(action, INITIAL);
  const error = state.status === "error" ? state : null;

  return (
    <div>
      <form action={formAction} className="flex flex-col gap-4">
        <ProfileFields teacher={teacher} profile={profile} zones={zones} error={error} />
        {error && error.field === null ? <FormError>{error.error}</FormError> : null}
        <Button type="submit" variant="primary" busy={pending}>
          {teacher ? "Save profile" : "Save time zone"}
        </Button>
      </form>
      {/* Always in the page, so a screen reader hears it when it fills. */}
      <p role="status" className="mt-3 min-h-5 text-sm text-ink-2">
        {state.status === "saved" ? (teacher ? "Profile saved." : "Time zone saved.") : ""}
      </p>
    </div>
  );
}
