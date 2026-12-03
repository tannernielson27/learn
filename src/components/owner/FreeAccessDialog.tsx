"use client";

import { useId, useRef, useState } from "react";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Field } from "@/components/ui/Field";
import { FieldError } from "@/components/ui/FieldError";
import { fieldClasses } from "@/components/ui/fieldClasses";
import {
  BAND_CAPS,
  FREE_ACCESS_WORDS,
  PROGRAM_BANDS,
  type AccessKind,
  type FreeAccessActionKind,
  type FreeAccessField,
  type ProgramBand,
  type ProgramKind,
} from "@/lib/owner/freeAccessState";

export interface FreeAccessDialogProps {
  /** Which dialog, or null when closed. */
  action: FreeAccessActionKind | null;
  workspaceName: string;
  name: string;
  /** For Give and Extend: the founder's account. */
  profileId: string;
  /** For Revoke: the grant. */
  grantId: string | null;
  /** The field the last answer marked, and its sentence. */
  error: { field: FreeAccessField; message: string } | null;
  busy: boolean;
  onSubmit: (data: FormData) => void;
  onCancel: () => void;
}

const LABEL = "text-sm font-semibold text-ink-1";
const CHOICE =
  "tap-target flex cursor-pointer items-start gap-3 rounded-sm border border-line-field bg-surface-1 px-3.5 py-3 text-base text-ink-1 transition-colors duration-fast hover:border-ink-2 has-checked:border-accent has-checked:bg-accent-soft";

const ACCESS_CHOICES: Record<AccessKind, string> = {
  beta: "Beta access",
  grandfathered: "Free access (grandfathered)",
};

const PROGRAM_CHOICES: Record<ProgramKind, string> = {
  program_trial: "Program trial, 30 days",
  program: "Program, under a contract",
};

function bandLabel(band: ProgramBand): string {
  return band === "XL"
    ? "XL, a number of teachers you give"
    : `${band}, ${BAND_CAPS[band]} teachers`;
}

/**
 * The confirm step for free access on the People page (#689): what the move does, the fields it
 * needs, and a confirm button that says the move. Give free access asks for the kind, an optional
 * last day and the reason; Give a Program for a trial or a contract, its band, and for a contract
 * its days and reference; Extend for the new last day; Revoke for an optional reason and whether
 * to Tell them (off unless ticked, ADR 0021 §7). Cancel, the close button and Escape change
 * nothing. A field the answer marks says so beside itself.
 */
export function FreeAccessDialog({
  action,
  workspaceName,
  name,
  profileId,
  grantId,
  error,
  busy,
  onSubmit,
  onCancel,
}: FreeAccessDialogProps) {
  const id = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const [programKind, setProgramKind] = useState<ProgramKind>("program_trial");
  const [band, setBand] = useState<ProgramBand>("S");
  const words = action ? FREE_ACCESS_WORDS[action] : null;

  function fieldError(field: FreeAccessField): string | undefined {
    return error?.field === field ? error.message : undefined;
  }

  function submit() {
    if (!action || busy || !formRef.current) return;
    const data = new FormData(formRef.current);
    data.set("action", action);
    if (action === "revoke") data.set("grant_id", grantId ?? "");
    else data.set("profile_id", profileId);
    onSubmit(data);
  }

  return (
    <ConfirmDialog
      open={action !== null}
      title={words ? words.title({ name, workspaceName }) : ""}
      description={words?.description}
      confirmLabel={words?.confirm ?? ""}
      onConfirm={submit}
      onCancel={() => {
        if (!busy) onCancel();
      }}
      busy={busy}
    >
      {action ? (
        <form
          ref={formRef}
          aria-label={words?.button}
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          {action === "give_access" ? (
            <>
              <fieldset className="flex flex-col gap-2">
                <legend className={`mb-2 ${LABEL}`}>What to give</legend>
                {(Object.keys(ACCESS_CHOICES) as AccessKind[]).map((kind, index) => (
                  <label key={kind} className={CHOICE}>
                    <input
                      type="radio"
                      name="kind"
                      value={kind}
                      defaultChecked={index === 0}
                      className="mt-0.5 size-5 shrink-0 accent-accent"
                    />
                    <span>{ACCESS_CHOICES[kind]}</span>
                  </label>
                ))}
                {fieldError("kind") ? <FieldError>{fieldError("kind")}</FieldError> : null}
              </fieldset>
              <Field
                label="Last day (optional)"
                name="ends_on"
                type="date"
                hint="Leave it empty for no end date."
                error={fieldError("ends_on")}
              />
            </>
          ) : null}

          {action === "give_program" ? (
            <>
              <fieldset className="flex flex-col gap-2">
                <legend className={`mb-2 ${LABEL}`}>What to give</legend>
                {(Object.keys(PROGRAM_CHOICES) as ProgramKind[]).map((kind) => (
                  <label key={kind} className={CHOICE}>
                    <input
                      type="radio"
                      name="kind"
                      value={kind}
                      checked={programKind === kind}
                      onChange={() => setProgramKind(kind)}
                      className="mt-0.5 size-5 shrink-0 accent-accent"
                    />
                    <span>{PROGRAM_CHOICES[kind]}</span>
                  </label>
                ))}
                {fieldError("kind") ? <FieldError>{fieldError("kind")}</FieldError> : null}
              </fieldset>
              <div className="grid gap-1.5">
                <label htmlFor={`${id}-band`} className={LABEL}>
                  Band
                </label>
                <select
                  id={`${id}-band`}
                  name="band"
                  value={band}
                  onChange={(event) => setBand(event.target.value as ProgramBand)}
                  aria-invalid={fieldError("band") ? true : undefined}
                  className={fieldClasses("h-13 px-3.5 text-lg")}
                >
                  {PROGRAM_BANDS.map((value) => (
                    <option key={value} value={value}>
                      {bandLabel(value)}
                    </option>
                  ))}
                </select>
                {fieldError("band") ? <FieldError>{fieldError("band")}</FieldError> : null}
              </div>
              {band === "XL" ? (
                <Field
                  label="Teachers"
                  name="teacher_cap"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={500}
                  required
                  error={fieldError("teacher_cap")}
                />
              ) : null}
              {programKind === "program" ? (
                <>
                  <Field
                    label="First day (optional)"
                    name="starts_on"
                    type="date"
                    hint="Leave it empty for today."
                    error={fieldError("starts_on")}
                  />
                  <Field
                    label="Last day"
                    name="ends_on"
                    type="date"
                    required
                    error={fieldError("ends_on")}
                  />
                  <Field
                    label="Contract reference"
                    name="contract_ref"
                    maxLength={200}
                    required
                    hint="An invoice number or a note. Campuses of one school share it."
                    error={fieldError("contract_ref")}
                  />
                </>
              ) : null}
            </>
          ) : null}

          {action === "extend_program" ? (
            <Field
              label="New last day"
              name="ends_on"
              type="date"
              required
              error={fieldError("ends_on")}
            />
          ) : null}

          {action !== "extend_program" ? (
            <div className="grid gap-1.5">
              <label htmlFor={`${id}-reason`} className={LABEL}>
                {action === "give_access" ? "Why they get it" : "Note (optional)"}
              </label>
              <textarea
                id={`${id}-reason`}
                name="reason"
                rows={2}
                maxLength={500}
                required={action === "give_access"}
                aria-invalid={fieldError("reason") ? true : undefined}
                aria-describedby={fieldError("reason") ? `${id}-reason-error` : undefined}
                className={fieldClasses("px-3 py-2 text-base")}
              />
              {fieldError("reason") ? (
                <FieldError id={`${id}-reason-error`}>{fieldError("reason")}</FieldError>
              ) : null}
            </div>
          ) : null}

          {action === "revoke" ? (
            <label className={CHOICE}>
              <input
                type="checkbox"
                name="tell_them"
                className="mt-0.5 size-5 shrink-0 accent-accent"
              />
              <span>Tell them: email the person who started the workspace</span>
            </label>
          ) : null}
        </form>
      ) : null}
    </ConfirmDialog>
  );
}
