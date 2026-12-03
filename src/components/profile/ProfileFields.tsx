"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useHydrated } from "@/components/assignments/useHydrated";
import { FieldError } from "@/components/ui/FieldError";
import { fieldClasses } from "@/components/ui/fieldClasses";
import {
  PROFILE_FIELDS,
  PROGRAM_TYPE_LABELS,
  PROGRAM_TYPES,
  STUDENT_COUNT_LABELS,
  STUDENT_COUNTS,
  type AccountProfile,
  type ProfileField,
} from "@/lib/account/profileOptions";

export interface ProfileFieldsProps {
  /** A teacher gets school, students and how many; everyone gets the time zone. */
  teacher: boolean;
  /** What is saved now. */
  profile: AccountProfile;
  /** Every zone offered, computed on the server so the server render and hydration match. */
  zones: readonly string[];
  /** The refusal from the last save; a field's own error goes under that field. */
  error: { field: ProfileField | null; error: string } | null;
}

const LABEL = "text-sm font-semibold text-ink-1";
const HINT = "text-sm text-ink-2";
const SELECT = fieldClasses("h-13 px-3 text-base");
const INPUT = fieldClasses("h-13 px-3.5 text-lg");

/** The zone this browser is on, or null before hydration and where Intl cannot say. */
function useBrowserZone(): string | null {
  const hydrated = useHydrated();
  if (!hydrated) return null;
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

function zoneLabel(zone: string): string {
  return zone.replaceAll("_", " ");
}

interface RowProps {
  id: string;
  label: string;
  hint?: string | null;
  error: string | null;
  children: (described: string | undefined) => ReactNode;
}

/** A label, its control, a hint and an error, with the control described by both. */
function Row({ id, label, hint, error, children }: RowProps) {
  const described =
    [hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean).join(" ") ||
    undefined;
  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      {children(described)}
      {hint ? (
        <p id={`${id}-hint`} className={HINT}>
          {hint}
        </p>
      ) : null}
      {error ? <FieldError id={`${id}-error`}>{error}</FieldError> : null}
    </div>
  );
}

/**
 * The profile's fields (#703), for the account page's Profile section and the one-time question
 * after a teacher signs up. Every one is optional. Each is controlled, so React's reset after an
 * action never jumps back to what was there before.
 *
 * With no zone saved, the select starts on this device's zone when the list offers it, and says
 * so; nothing is saved until the form is.
 */
export function ProfileFields({ teacher, profile, zones, error }: ProfileFieldsProps) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const [school, setSchool] = useState(profile.schoolName ?? "");
  const [programType, setProgramType] = useState<string>(profile.programType ?? "");
  const [studentCount, setStudentCount] = useState<string>(profile.studentCount ?? "");
  // Null until the person picks one: until then the saved zone, or this device's.
  const [picked, setPicked] = useState<string | null>(null);
  const browserZone = useBrowserZone();
  const suggested =
    profile.timeZone === null && browserZone && zones.includes(browserZone) ? browserZone : null;
  const zone = picked ?? profile.timeZone ?? suggested ?? "";
  const fromDevice = picked === null && suggested !== null;

  const errorFor = (field: ProfileField) => (error?.field === field ? error.error : null);

  useEffect(() => {
    if (!error?.field) return;
    box.current?.querySelector<HTMLElement>(`[name="${PROFILE_FIELDS[error.field]}"]`)?.focus();
  }, [error]);

  return (
    <div ref={box} className="flex flex-col gap-4">
      {teacher ? (
        <>
          <Row
            id={`${id}-school`}
            label="School"
            hint="The school or college you teach for."
            error={errorFor("schoolName")}
          >
            {(described) => (
              <input
                id={`${id}-school`}
                name={PROFILE_FIELDS.schoolName}
                type="text"
                autoComplete="organization"
                value={school}
                onChange={(event) => setSchool(event.target.value)}
                aria-invalid={errorFor("schoolName") ? true : undefined}
                aria-describedby={described}
                className={INPUT}
              />
            )}
          </Row>
          <Row id={`${id}-program`} label="Students you teach" error={errorFor("programType")}>
            {(described) => (
              <select
                id={`${id}-program`}
                name={PROFILE_FIELDS.programType}
                value={programType}
                onChange={(event) => setProgramType(event.target.value)}
                aria-invalid={errorFor("programType") ? true : undefined}
                aria-describedby={described}
                className={SELECT}
              >
                <option value="">Not given</option>
                {PROGRAM_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {PROGRAM_TYPE_LABELS[type]}
                  </option>
                ))}
              </select>
            )}
          </Row>
          <Row
            id={`${id}-count`}
            label="How many students"
            hint="Roughly, across all your classes."
            error={errorFor("studentCount")}
          >
            {(described) => (
              <select
                id={`${id}-count`}
                name={PROFILE_FIELDS.studentCount}
                value={studentCount}
                onChange={(event) => setStudentCount(event.target.value)}
                aria-invalid={errorFor("studentCount") ? true : undefined}
                aria-describedby={described}
                className={SELECT}
              >
                <option value="">Not given</option>
                {STUDENT_COUNTS.map((band) => (
                  <option key={band} value={band}>
                    {STUDENT_COUNT_LABELS[band]}
                  </option>
                ))}
              </select>
            )}
          </Row>
        </>
      ) : null}
      <Row
        id={`${id}-zone`}
        label="Time zone"
        hint={fromDevice ? "Filled in from this device." : null}
        error={errorFor("timeZone")}
      >
        {(described) => (
          <select
            id={`${id}-zone`}
            name={PROFILE_FIELDS.timeZone}
            value={zone}
            onChange={(event) => setPicked(event.target.value)}
            aria-invalid={errorFor("timeZone") ? true : undefined}
            aria-describedby={described}
            className={SELECT}
          >
            <option value="">Not set</option>
            {zones.map((name) => (
              <option key={name} value={name}>
                {zoneLabel(name)}
              </option>
            ))}
          </select>
        )}
      </Row>
    </div>
  );
}
