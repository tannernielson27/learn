import Link from "next/link";
import { buttonClasses } from "@/components/ui/Button";
import { DELETE_ACCOUNT_PATH } from "@/lib/account/deletion";
import type { SignedInViewer } from "@/lib/classes/viewer";
import type { AccountSectionProps } from "../accountSection";
import { AccountSubBlock } from "../AccountSubBlock";
import { DownloadDataButton } from "../DownloadDataButton";

/** What the file holds, said to the person whose file it is (docs/glossary.md wording). */
function whatTheFileHolds(role: SignedInViewer["role"]): string {
  if (role === "instructor" || role === "admin") {
    return "One file with your profile, your workspace, and the quizzes, questions and case studies you wrote, with their answers and rationales.";
  }
  if (role === "student") {
    return "One file with your profile, your classes, your answers and scores from live sessions and assignments, and your practice. Correct answers and rationales are in it only after the results are shown to you.";
  }
  return "One file with your name, email address and when you joined.";
}

/** What deleting means, in one line, before the person opens the screen that spells it out. */
function whatDeletingDoes(role: SignedInViewer["role"]): string {
  if (role === "instructor" || role === "admin") {
    return "Your account is locked for 14 days and then deleted. Your workspace passes to a colleague, or closes if you are its only teacher.";
  }
  if (role === "student") {
    return "Your account is locked for 14 days and then deleted. You leave your classes; your answers in live sessions stay with the class, with no name.";
  }
  return "Your account is locked for 14 days and then deleted.";
}

/**
 * Your data (#706, #708): download everything the account holds as one JSON file, then "Delete
 * your account", which opens the screen that says what happens and asks to confirm.
 */
export function YourDataSection({ viewer, demo }: AccountSectionProps) {
  return (
    <>
      <DownloadBlock viewer={viewer} demo={demo} />
      <AccountSubBlock id="delete-your-account" title="Delete your account">
        {demo ? (
          <p>The demo account is shared, so it cannot be deleted.</p>
        ) : (
          <>
            <p className="measure mb-1">{whatDeletingDoes(viewer.role)}</p>
            <p className="mb-3">
              You can cancel at any time before then. Download your data first.
            </p>
            <Link href={DELETE_ACCOUNT_PATH} className={`${buttonClasses()} border-rule-strong`}>
              Delete your account
            </Link>
          </>
        )}
      </AccountSubBlock>
    </>
  );
}

function DownloadBlock({ viewer, demo }: AccountSectionProps) {
  return (
    <AccountSubBlock id="download-your-data" title="Download your data">
      {demo ? (
        <p>The demo account is shared, so it has no data of its own to download.</p>
      ) : (
        <>
          <p className="measure mb-1">{whatTheFileHolds(viewer.role)}</p>
          <p className="mb-3">It is a JSON file. You can download it once every 10 minutes.</p>
          <DownloadDataButton />
        </>
      )}
    </AccountSubBlock>
  );
}
