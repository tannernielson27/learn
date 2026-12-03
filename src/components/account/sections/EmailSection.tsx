import type { AccountSectionProps } from "../accountSection";

/** Email: the address the person signs in with, and where LeaRN writes to them. */
export function EmailSection({ viewer }: AccountSectionProps) {
  return (
    <p className="text-ink-2">
      You sign in with <span className="font-medium break-words text-ink-1">{viewer.email}</span>.
    </p>
  );
}
