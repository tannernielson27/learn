import Link from "next/link";
import { AUTH_HEADING, AUTH_SUBLINE } from "@/components/auth/AuthFrame";
import { Notice } from "@/components/ui/Notice";
import { textLinkClasses } from "@/components/ui/TextLink";
import type { DeleteAccountState } from "@/lib/account/deleteRequest";
import {
  blockedReason,
  consequences,
  DEMO_DELETE_REFUSED,
  needsClose,
  needsSuccessor,
  type DeletionPreview,
} from "@/lib/account/deletion";
import { ACCOUNT_PATH } from "@/lib/auth/accountPaths";
import { DeleteAccountForm } from "./DeleteAccountForm";

/** Where a founder cancels a subscription: the workspace page's Billing section. */
export const BILLING_LINK = "/author/workspace#billing-heading";
export const DOWNLOAD_LINK = `${ACCOUNT_PATH}#download-your-data`;

export interface DeleteAccountScreenProps {
  email: string;
  /** Null when the database could not say: the form is not offered on a guess. */
  preview: DeletionPreview | null;
  demo: boolean;
  /** The day it would be deleted if asked now: 14 days on. */
  deleteAfter: Date;
  action: (state: DeleteAccountState, formData: FormData) => Promise<DeleteAccountState>;
}

/**
 * "Delete your account" (#708): Download your data first, then what happens for this person, in
 * order, with the date; then the form, or the reason there is none. The words say what it does:
 * red is for marked answers (docs/04), so the danger is the heavy rule and the plain sentences.
 */
export function DeleteAccountScreen({
  email,
  preview,
  demo,
  deleteAfter,
  action,
}: DeleteAccountScreenProps) {
  const blocked = demo ? DEMO_DELETE_REFUSED : preview ? blockedReason(preview) : null;
  return (
    <>
      <h1 className={AUTH_HEADING}>Delete your account</h1>
      <p className={AUTH_SUBLINE}>For {email}.</p>

      <p className="mb-6">
        Before you go,{" "}
        <Link href={DOWNLOAD_LINK} className={textLinkClasses({ kind: "inline" })}>
          download your data
        </Link>
        . Once the account is deleted it cannot be brought back.
      </p>

      {preview ? (
        <>
          <h2 className="mb-2 font-medium text-ink-1">What happens</h2>
          <ol className="mb-8 list-decimal space-y-2 pl-5 text-ink-2">
            {consequences(preview, deleteAfter).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ol>
        </>
      ) : null}

      {!preview && !demo ? (
        <Notice role="alert" live={false}>
          What deleting would change could not be checked just now. Try again in a moment.
        </Notice>
      ) : blocked ? (
        <Notice
          role="alert"
          live={false}
          action={
            preview?.hasSubscription && !demo ? (
              <Link href={BILLING_LINK} className={textLinkClasses()}>
                Go to Billing
              </Link>
            ) : undefined
          }
        >
          {blocked}
        </Notice>
      ) : preview ? (
        <DeleteAccountForm
          action={action}
          email={email}
          colleagues={needsSuccessor(preview) ? preview.colleagues : []}
          closeWorkspace={
            needsClose(preview)
              ? `Close ${preview.workspaceName ? `"${preview.workspaceName}"` : "the workspace"}, and take its students off its classes.`
              : null
          }
        />
      ) : null}

      <p className="mt-8">
        <Link href={ACCOUNT_PATH} className={textLinkClasses()}>
          Keep my account
        </Link>
      </p>
    </>
  );
}
