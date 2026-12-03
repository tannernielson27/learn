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

/**
 * Your data (#706): download everything the account holds as one JSON file. #708 adds "Delete your
 * account" as a second sub-block here.
 */
export function YourDataSection({ viewer, demo }: AccountSectionProps) {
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
