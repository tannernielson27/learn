/**
 * "Delete your account" and "Cancel deletion" (#708), with their dependencies passed in so the
 * Server Functions in src/app/account/delete stay a few lines of wiring and this is tested whole.
 *
 * Asking: the demo account is refused, the typed address must be the one the person signs in
 * with, every try counts against `account_delete` (failing closed), the database answers one
 * word for `auth.uid()`, and on `requested` the confirmation email goes at once, kind
 * `account_deletion_requested` (required). A send that fails does not undo the request: the
 * screen and the reminder still say the date.
 */
import type { LoggedEmailSender } from "@/lib/email/send";
import {
  accountDeletionIdempotencyKey,
  renderAccountDeletionEmail,
} from "@/lib/email/templates/accountDeletion";
import type { AccountDeletionStore } from "@/lib/supabase/accountDeletion";
import type { AccountDeleteAllowance } from "./deleteLimit";
import {
  CANCEL_FAILED,
  DELETE_FAILED,
  DELETE_RATE_LIMITED,
  DEMO_DELETE_REFUSED,
  EMAIL_MISMATCH,
  OUTCOME_ERRORS,
  confirmationMatches,
  parseSuccessor,
} from "./deletion";

export type DeleteAccountState =
  | { status: "idle" }
  | { status: "error"; error: string }
  | { status: "requested"; deleteAfter: string };

export interface DeleteAccountDeps {
  userId: string;
  email: string;
  demo: boolean;
  take: (userId: string) => Promise<AccountDeleteAllowance>;
  store: () => AccountDeletionStore;
  send: () => LoggedEmailSender;
  /** The delete screen's full URL on the canonical origin, for the email's button. */
  link: () => string;
}

export async function requestAccountDeletion(
  form: FormData,
  deps: DeleteAccountDeps,
): Promise<DeleteAccountState> {
  if (deps.demo) return { status: "error", error: DEMO_DELETE_REFUSED };

  const allowance = await deps.take(deps.userId);
  if (allowance === "rate_limited") return { status: "error", error: DELETE_RATE_LIMITED };
  if (allowance !== "ok") return { status: "error", error: DELETE_FAILED };

  if (!confirmationMatches(form.get("confirmEmail"), deps.email)) {
    return { status: "error", error: EMAIL_MISMATCH };
  }

  let answer: Awaited<ReturnType<AccountDeletionStore["request"]>>;
  try {
    answer = await deps.store().request({
      successor: parseSuccessor(form.get("successor")),
      closeWorkspace: form.get("closeWorkspace") === "on",
    });
  } catch (error) {
    console.error("[account] a deletion could not be asked for", {
      error: error instanceof Error ? error.message : "unknown",
    });
    return { status: "error", error: DELETE_FAILED };
  }

  const { outcome, deleteAfter } = answer;
  if (outcome !== "requested" && outcome !== "already_requested") {
    return { status: "error", error: OUTCOME_ERRORS[outcome] };
  }
  if (!deleteAfter) return { status: "error", error: DELETE_FAILED };

  if (outcome === "requested") {
    const result = await deps.send()({
      kind: "account_deletion_requested",
      to: deps.email,
      profileId: deps.userId,
      ...renderAccountDeletionEmail("account_deletion_requested", deleteAfter, deps.link()),
      idempotencyKey: accountDeletionIdempotencyKey(
        "account_deletion_requested",
        deps.userId,
        deleteAfter,
      ),
    });
    if (result.status !== "sent") {
      console.error("[account] the deletion email did not send", {
        status: result.status,
        kind: result.status === "failed" ? result.errorKind : undefined,
      });
    }
  }
  return { status: "requested", deleteAfter: deleteAfter.toISOString() };
}

export type CancelDeletionResult = { ok: true } | { ok: false; error: string };

export async function cancelAccountDeletion(
  store: AccountDeletionStore,
): Promise<CancelDeletionResult> {
  try {
    await store.cancel();
    // 'not_pending' is the same end state: nothing is waiting.
    return { ok: true };
  } catch (error) {
    console.error("[account] a deletion could not be cancelled", {
      error: error instanceof Error ? error.message : "unknown",
    });
    return { ok: false, error: CANCEL_FAILED };
  }
}
