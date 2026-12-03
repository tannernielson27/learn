/**
 * What a workspace's billing state is, from the one row `public.workspace_access()` answers
 * (#517), for the billing page (#519) to word. Pure: no React, no Next, no Supabase, no Stripe.
 * It decides nothing: `hasAccess` is the database's answer, and nothing enforces it until #521.
 * It holds no interface wording either, which belongs to the page and docs/glossary.md.
 */

/** A grant from before plans (#517): free access, 10 teachers, no plan of its own. */
export type LegacyGrantKind = "exempt" | "grandfathered" | "beta";

/**
 * A grant that carries a plan and a teacher cap (#659, ADR 0020): a one-time semester pass, or an
 * owner-issued Program trial or contract.
 */
export type PlanGrantKind = "semester" | "program_trial" | "program";

/** Access that does not come from a Stripe subscription (`public.access_grants.kind`). */
export type GrantKind = LegacyGrantKind | PlanGrantKind;

/**
 * The workspace's plan as `private.org_plan` decides it (#659). `legacy` is an exempt,
 * grandfathered or beta workspace; null is no plan (and an unknown Stripe price).
 */
export type WorkspacePlan = "individual" | "team" | "program" | "legacy";

/** The cap a workspace with no plan, or a legacy grant, keeps (ADR 0020). */
export const LEGACY_TEACHER_CAP = 10;

/**
 * The row as the database sends it. Every column but `has_access` and `source` can be null
 * (no grant, no subscription in this deployment's mode), whatever the generated types say.
 */
export type WorkspaceAccessRow = {
  has_access: boolean;
  source: string;
  grant_kind: string | null;
  status: string | null;
  trial_end: string | null;
  current_period_end: string | null;
  cancel_at_period_end: boolean | null;
  is_founder: boolean | null;
  /**
   * Appended by #659. Optional: a database that has not reached that migration sends none, and
   * the workspace then keeps 10 teachers and no plan, as it does in that database.
   */
  plan?: string | null;
  teacher_cap?: number | null;
  grant_ends_at?: string | null;
};

export type BillingState =
  /** On a legacy grant: nothing to pay, nothing to manage. */
  | { kind: "free"; grant: LegacyGrantKind }
  /**
   * On a grant with a plan (#659): a semester pass, a Program trial or a Program contract, until
   * `endsAt` (null: until revoked). `teacherCap` is the workspace's cap.
   */
  | { kind: PlanGrantKind; endsAt: string | null; teacherCap: number }
  /** In the free trial. `convertsToPaid` is false once the founder has cancelled it. */
  | { kind: "trial"; endsAt: string | null; convertsToPaid: boolean }
  /** Paying. `renews` is false once cancelled: access ends at `periodEndsAt`. */
  | { kind: "active"; periodEndsAt: string | null; renews: boolean }
  /** A payment failed and Stripe is retrying. Access continues meanwhile. */
  | { kind: "payment_failed"; periodEndsAt: string | null }
  /** No access: never subscribed (`status` null) or lapsed (`status` is Stripe's). */
  | { kind: "none"; status: string | null };

export type WorkspaceAccess = {
  hasAccess: boolean;
  /** Only the teacher who founded the workspace manages its billing. */
  canManage: boolean;
  /** The workspace's plan, or null for none. */
  plan: WorkspacePlan | null;
  /** The most teachers the workspace may hold; invitations stop there (#659). */
  teacherCap: number;
  state: BillingState;
};

const LEGACY_GRANT_KINDS: readonly string[] = [
  "exempt",
  "grandfathered",
  "beta",
] satisfies LegacyGrantKind[];
const PLAN_GRANT_KINDS: readonly string[] = [
  "semester",
  "program_trial",
  "program",
] satisfies PlanGrantKind[];
const PLANS: readonly string[] = [
  "individual",
  "team",
  "program",
  "legacy",
] satisfies WorkspacePlan[];

function isLegacyGrantKind(value: string | null): value is LegacyGrantKind {
  return value !== null && LEGACY_GRANT_KINDS.includes(value);
}

function isPlanGrantKind(value: string | null): value is PlanGrantKind {
  return value !== null && PLAN_GRANT_KINDS.includes(value);
}

function planOf(value: string | null | undefined): WorkspacePlan | null {
  return typeof value === "string" && PLANS.includes(value) ? (value as WorkspacePlan) : null;
}

/**
 * The view of a `workspace_access()` row, or null when there is no row: the caller is not a
 * teacher of a workspace, and the page shows nothing about billing.
 */
export function toWorkspaceAccess(
  row: WorkspaceAccessRow | null | undefined,
): WorkspaceAccess | null {
  if (!row) return null;
  const teacherCap = row.teacher_cap ?? LEGACY_TEACHER_CAP;
  return {
    hasAccess: row.has_access,
    canManage: row.is_founder === true,
    plan: planOf(row.plan),
    teacherCap,
    state: stateOf(row, teacherCap),
  };
}

function stateOf(row: WorkspaceAccessRow, teacherCap: number): BillingState {
  if (row.source === "grant" && isLegacyGrantKind(row.grant_kind)) {
    return { kind: "free", grant: row.grant_kind };
  }
  if (row.source === "grant" && isPlanGrantKind(row.grant_kind)) {
    return { kind: row.grant_kind, endsAt: row.grant_ends_at ?? null, teacherCap };
  }
  const renews = row.cancel_at_period_end !== true;
  switch (row.source === "subscription" ? row.status : null) {
    case "trialing":
      return { kind: "trial", endsAt: row.trial_end, convertsToPaid: renews };
    case "active":
      return { kind: "active", periodEndsAt: row.current_period_end, renews };
    case "past_due":
      return { kind: "payment_failed", periodEndsAt: row.current_period_end };
    default:
      return { kind: "none", status: row.status };
  }
}
