import Link from "next/link";
import { leaveClassAction } from "@/app/account/actions";
import { ConfirmSubmit } from "@/components/classes/ConfirmSubmit";
import { textLinkClasses } from "@/components/ui/TextLink";
import { STUDENT_HOME } from "@/lib/classes/classes";
import {
  LEAVE_CLASS_DEMO,
  LEAVE_CLASS_WARNING,
  YOUR_CLASSES_UNAVAILABLE,
  classCountLine,
  yourClassRows,
} from "@/lib/classes/yourClasses";
import { myClasses } from "@/lib/supabase/classInvites";
import type { AccountSectionProps } from "../accountSection";

/** The count line's id: focus lands on it after a class is left, as that row leaves the page. */
const COUNT_ID = "your-classes-count";

/**
 * Your classes, for a student (#709): each class they are in, whose workspace it is and when they
 * joined, with Leave class behind a confirm step that says what leaving stops and keeps. The
 * Server Function checks the role and the demo account again; the database deletes the caller's
 * own membership only.
 */
export async function YourClassesSection({ viewer, demo }: AccountSectionProps) {
  const classes = await myClasses(viewer.supabase);
  if (classes === null) return <p className="text-ink-2">{YOUR_CLASSES_UNAVAILABLE}</p>;

  const rows = yourClassRows(classes);
  const count = (
    <p id={COUNT_ID} tabIndex={-1} className="mb-4 text-ink-2 focus:outline-none">
      {classCountLine(rows.length)}
    </p>
  );
  if (rows.length === 0) {
    return (
      <>
        {count}
        {/* The student home holds the class code form. */}
        <Link href={STUDENT_HOME} className={textLinkClasses()}>
          Join a class
        </Link>
      </>
    );
  }

  return (
    <>
      {count}
      <ul
        aria-label="Your classes"
        className="flex flex-col divide-y divide-line border-y border-line"
      >
        {rows.map((row) => (
          <li
            key={row.id}
            className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3"
          >
            <span className="flex min-w-0 flex-col">
              <span className="break-words text-ink-1">{row.name}</span>
              {row.workspaceName ? (
                <span className="break-words text-sm text-ink-2">{row.workspaceName}</span>
              ) : null}
              {row.joined ? <span className="text-sm text-ink-2">{row.joined}</span> : null}
            </span>
            {demo ? null : (
              <ConfirmSubmit
                action={leaveClassAction.bind(null, row.id)}
                label="Leave class"
                ariaLabel={`Leave class ${row.name}`}
                confirmLabel="Leave class"
                warning={LEAVE_CLASS_WARNING}
                focusOnSuccess={COUNT_ID}
              />
            )}
          </li>
        ))}
      </ul>
      {/* leaveClassAction refuses the demo account too; this only spares buttons that cannot work. */}
      {demo ? <p className="mt-4 text-ink-2">{LEAVE_CLASS_DEMO}</p> : null}
    </>
  );
}
