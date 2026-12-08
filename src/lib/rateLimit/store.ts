/**
 * The shared rate limiter's interface (#234).
 *
 * Every limit whose caller has not signed in — sign-in, class invites, the reminder cron — counts
 * through a `RateLimitStore`. In production that is `private.hit_rate_limit` in Postgres
 * (`postgresStore.ts`), so the count holds across every Vercel instance. Tests use the in-memory
 * fake in `testing/memoryStore.ts`, which behaves the same way and is never imported by app code.
 *
 * A store answers one question: count one hit on this key, and was it within the limit? When it
 * cannot answer it rejects with `RateLimitUnavailableError`, and each caller decides what that
 * means for its own path (sign-in and invites refuse; see their modules).
 */

export interface RateLimit {
  attempts: number;
  windowMs: number;
}

/**
 * Every bucket the app counts in. A bucket names one limit; its keys are the callers, addresses or
 * classes that limit counts. The database refuses any bucket outside `^[a-z][a-z0-9_]{0,47}$`.
 */
export const RATE_LIMIT_BUCKETS = [
  "sign_in_email",
  "sign_in_demo",
  "sign_in_invite_class",
  "sign_in_invite_total",
  "sign_in_address_pair",
  "sign_in_address",
  // #306: one-time code tries, per caller and per address.
  "sign_in_code",
  "sign_in_code_pair",
  "sign_in_code_address",
  // Password tries, in the same three tiers (`src/lib/auth/passwordLimit.ts`).
  "sign_in_password",
  "sign_in_password_pair",
  "sign_in_password_address",
  // #359: sign-up tries, in the same three tiers (`src/lib/auth/signUpLimit.ts`).
  "sign_up",
  "sign_up_pair",
  "sign_up_address",
  // Class code tries, per calling address (`src/lib/auth/classCodeLimit.ts`).
  "class_code",
  "cron_denied",
  "cron_runs",
  // #241: per student, failing open (see `src/lib/practice/limits.ts`).
  "practice_answer",
  "practice_start",
  // #360: the welcome email, one ceiling for the whole deployment (`src/lib/auth/welcomeLimit.ts`).
  "welcome_email",
  // Workspace invitation emails: per inviter a day, and one ceiling for the whole deployment
  // (`src/lib/workspace/inviteEmailLimit.ts`).
  "workspace_invite_inviter",
  "workspace_invite_email",
  // Posts to an invitation page, per calling address (`src/lib/workspace/acceptLimit.ts`).
  "workspace_invite_accept",
  // #520: posts to a beta pass page, per calling address (`src/lib/betaPass/redeemLimit.ts`).
  "beta_pass_redeem",
  // #663: semester codes typed in Billing, per calling address (`src/lib/billing/offerCodeLimit.ts`).
  "offer_code_redeem",
  // #519: Checkout and Customer Portal sessions, per teacher (`src/lib/billing/sessionLimit.ts`).
  "billing_session",
  // #342: AI import's Claude calls, per teacher (`src/lib/aiImport/parseLimit.ts`).
  "ai_import_parse",
  // #343: AI import's extract calls, per teacher (`src/lib/aiImport/parseLimit.ts`).
  "ai_import_extract",
  // #345: batch starts per teacher, and one claim per extract unit (`src/lib/aiImport/upload`).
  "ai_import_batch",
  "ai_import_unit",
  // #593: changes on the review screen, per teacher (`src/lib/aiImport/review/limit.ts`).
  "ai_import_review",
  // #621 (ADR 0018 decision 5): AI drafting's Claude calls, per teacher, failing closed
  // (`src/lib/ai/draftLimit.ts`).
  "ai_draft_rationale",
  "ai_draft_variant",
  // #687: Add a person and Send again on the owner's People page, per owner, failing closed
  // (`src/lib/owner/addLimit.ts`).
  "owner_add_person",
  // #706: "Download your data", one file per account in ten minutes (`src/lib/account/exportLimit.ts`).
  "account_export",
  // #707: unsubscribe posts, per calling address (`src/lib/emailPreferences/unsubscribeLimit.ts`).
  "email_unsubscribe",
  // #708: "Delete your account" confirmations, per account, failing closed
  // (`src/lib/account/deleteLimit.ts`).
  "account_delete",
] as const;

export type RateLimitBucket = (typeof RATE_LIMIT_BUCKETS)[number];

export interface RateLimitStore {
  /**
   * Counts one hit on `key` in `bucket` and resolves true while the window has room. Calls over
   * the limit are counted but capped, so hammering neither shortens nor lengthens the wait.
   * Rejects with `RateLimitUnavailableError` when the answer cannot be had.
   */
  hit(bucket: RateLimitBucket, key: string, limit: Readonly<RateLimit>): Promise<boolean>;
}

/** The store could not answer. The message names a code at most, never a key. */
export class RateLimitUnavailableError extends Error {
  constructor(reason: string) {
    super(`the shared rate limiter could not answer (${reason})`);
    this.name = "RateLimitUnavailableError";
  }
}
