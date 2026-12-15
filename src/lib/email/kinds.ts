/**
 * Every kind of email the app sends, and whether a person can switch it off (#707).
 *
 * Owner decisions: a person can switch off optional mail; payment, security and sign-in mail
 * always sends, with no switch. `EMAIL_KIND_POLICY` is the one place that says which is which:
 * it is typed over every `EmailKind`, so adding a kind without classifying it is a type error.
 *
 * - A required kind is sent without asking anyone's preferences (`sendLoggedEmail` never looks).
 * - An optional kind names a category. `sendLoggedEmail` asks the database whether the account
 *   has switched that category off (`log_optional_email_send`, migration
 *   20261208000300_email_preferences) and, if it has, sends nothing and logs the send as
 *   suppressed with error_kind `opted_out`. Every optional email carries a one-click unsubscribe
 *   link for its category (`./unsubscribe.ts`).
 *
 * A new optional category is a new column on `public.email_preferences` and a new entry in
 * `EMAIL_CATEGORIES` and `EMAIL_CATEGORY_COPY`.
 *
 * Pure: no Next, no Supabase, no environment.
 */

/** What the email is. The same list as `private.email_kind`. */
export const EMAIL_KINDS = [
  "sign_in",
  "sign_in_code",
  "reset",
  "class_invite",
  "welcome",
  "workspace_invite",
  "reminder",
  "access_granted",
  "access_revoked",
  "owner_invite",
  "digest",
  // #708: Delete your account. Asked, 2 days before, and done.
  "account_deletion_requested",
  "account_deletion_reminder",
  "account_deleted",
] as const;

export type EmailKind = (typeof EMAIL_KINDS)[number];

/** The switches a person has. Each is a boolean column on `public.email_preferences`. */
export const EMAIL_CATEGORIES = ["assignment_reminders"] as const;

export type EmailCategory = (typeof EMAIL_CATEGORIES)[number];

/** Why a required kind always sends. */
export type RequiredReason =
  /** The way into the app: a sign-in link or code, or an invitation someone asked to send. */
  | "sign_in"
  /** A password reset, or anything else that protects the account. */
  | "security"
  /** Free or paid access given or taken away. */
  | "billing"
  /** About the account itself: the welcome when it is made, and its deletion (#708). */
  | "account"
  /** The platform owner's daily report (ADR 0021 decision 6). */
  | "owner";

export type EmailKindPolicy =
  | { readonly required: true; readonly reason: RequiredReason }
  | { readonly required: false; readonly category: EmailCategory };

/** Every kind, classified. A kind missing here does not type-check. */
export const EMAIL_KIND_POLICY = {
  sign_in: { required: true, reason: "sign_in" },
  sign_in_code: { required: true, reason: "sign_in" },
  reset: { required: true, reason: "security" },
  class_invite: { required: true, reason: "sign_in" },
  welcome: { required: true, reason: "account" },
  workspace_invite: { required: true, reason: "sign_in" },
  reminder: { required: false, category: "assignment_reminders" },
  access_granted: { required: true, reason: "billing" },
  access_revoked: { required: true, reason: "billing" },
  owner_invite: { required: true, reason: "sign_in" },
  digest: { required: true, reason: "owner" },
  account_deletion_requested: { required: true, reason: "account" },
  account_deletion_reminder: { required: true, reason: "account" },
  account_deleted: { required: true, reason: "account" },
} as const satisfies { readonly [K in EmailKind]: EmailKindPolicy };

type Policy = typeof EMAIL_KIND_POLICY;

/** The kinds a person can switch off. */
export type OptionalEmailKind = {
  [K in EmailKind]: Policy[K] extends { required: false } ? K : never;
}[EmailKind];

/** The kinds that always send. */
export type RequiredEmailKind = Exclude<EmailKind, OptionalEmailKind>;

/** The category an optional kind belongs to, or null for a kind that always sends. */
export function emailCategoryOf(kind: EmailKind): EmailCategory | null {
  const policy: EmailKindPolicy = EMAIL_KIND_POLICY[kind];
  return policy.required ? null : policy.category;
}

export function isEmailCategory(value: unknown): value is EmailCategory {
  return typeof value === "string" && (EMAIL_CATEGORIES as readonly string[]).includes(value);
}

/** What the account page and the unsubscribe page call each category. */
export const EMAIL_CATEGORY_COPY: {
  readonly [C in EmailCategory]: { readonly label: string; readonly description: string };
} = {
  assignment_reminders: {
    label: "Assignment reminders",
    description:
      "When an assignment opens, and the day before it closes if you have not submitted it.",
  },
};

/** The line under the switches, on the account page and the unsubscribe page. */
export const ALWAYS_SENT_LINE = "Payment, security and sign-in emails always send.";
