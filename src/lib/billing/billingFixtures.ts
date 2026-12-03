/**
 * The Billing section's states, for its component tests, the gallery (`/gallery/billing`) and the
 * screenshots (#519, #661). Each is what `toWorkspaceAccess` makes of one `workspace_access()` row, plus
 * the two things the page knows besides: whether Stripe is set up here and whether a free trial is
 * still on offer. No Stripe ids and nothing about any real workspace.
 */
import type { WorkspaceAccess } from "./access";

export interface BillingFixture {
  label: string;
  access: WorkspaceAccess;
  configured: boolean;
  trialAvailable: boolean;
}

const TRIAL_END = "2026-11-03T15:00:00Z";
const PERIOD_END = "2026-12-03T15:00:00Z";
// Midnight in Mountain time on 1 May is still 30 April there.
const PASS_END = "2027-05-01T05:00:00Z";
// A contract through 31 August 2027 ends at midnight MDT; a Program trial ends 30 days on.
const PROGRAM_END = "2027-09-01T06:00:00Z";
const PROGRAM_TRIAL_END = "2027-01-02T15:00:00Z";

export const BILLING_FIXTURES = {
  free: {
    label: "Free access",
    access: {
      hasAccess: true,
      canManage: true,
      plan: "legacy",
      teacherCap: 10,
      state: { kind: "free", grant: "beta" },
    },
    configured: true,
    trialAvailable: true,
  },
  trial: {
    label: "Free trial",
    access: {
      hasAccess: true,
      canManage: true,
      plan: "team",
      teacherCap: 5,
      state: { kind: "trial", endsAt: TRIAL_END, convertsToPaid: true },
    },
    configured: true,
    trialAvailable: false,
  },
  "trial-cancelled": {
    label: "Free trial, cancelled",
    access: {
      hasAccess: true,
      canManage: true,
      plan: "team",
      teacherCap: 5,
      state: { kind: "trial", endsAt: TRIAL_END, convertsToPaid: false },
    },
    configured: true,
    trialAvailable: false,
  },
  active: {
    label: "Subscribed",
    access: {
      hasAccess: true,
      canManage: true,
      plan: "team",
      teacherCap: 5,
      state: { kind: "active", periodEndsAt: PERIOD_END, renews: true },
    },
    configured: true,
    trialAvailable: false,
  },
  "active-individual": {
    label: "Subscribed, Individual plan",
    access: {
      hasAccess: true,
      canManage: true,
      plan: "individual",
      teacherCap: 1,
      state: { kind: "active", periodEndsAt: PERIOD_END, renews: true },
    },
    configured: true,
    trialAvailable: false,
  },
  ending: {
    label: "Subscription ending",
    access: {
      hasAccess: true,
      canManage: true,
      plan: "team",
      teacherCap: 5,
      state: { kind: "active", periodEndsAt: PERIOD_END, renews: false },
    },
    configured: true,
    trialAvailable: false,
  },
  "payment-failed": {
    label: "Payment failed",
    access: {
      hasAccess: true,
      canManage: true,
      plan: "team",
      teacherCap: 5,
      state: { kind: "payment_failed", periodEndsAt: PERIOD_END },
    },
    configured: true,
    trialAvailable: false,
  },
  "start-trial": {
    label: "No subscription, free trial on offer",
    access: {
      hasAccess: false,
      canManage: true,
      plan: null,
      teacherCap: 10,
      state: { kind: "none", status: null },
    },
    configured: true,
    trialAvailable: true,
  },
  subscribe: {
    label: "Subscription ended, no free trial",
    access: {
      hasAccess: false,
      canManage: true,
      plan: null,
      teacherCap: 10,
      state: { kind: "none", status: "canceled" },
    },
    configured: true,
    trialAvailable: false,
  },
  semester: {
    label: "Semester pass",
    access: {
      hasAccess: true,
      canManage: true,
      plan: "team",
      teacherCap: 5,
      state: { kind: "semester", endsAt: PASS_END, teacherCap: 5 },
    },
    configured: true,
    trialAvailable: false,
  },
  "semester-individual": {
    label: "Semester pass, Individual plan, a colleague's view",
    access: {
      hasAccess: true,
      canManage: false,
      plan: "individual",
      teacherCap: 1,
      state: { kind: "semester", endsAt: PASS_END, teacherCap: 1 },
    },
    configured: true,
    trialAvailable: false,
  },
  program: {
    label: "A Program contract",
    access: {
      hasAccess: true,
      canManage: true,
      plan: "program",
      teacherCap: 40,
      state: { kind: "program", endsAt: PROGRAM_END, teacherCap: 40 },
    },
    configured: true,
    trialAvailable: false,
  },
  "program-trial": {
    label: "A Program trial",
    access: {
      hasAccess: true,
      canManage: true,
      plan: "program",
      teacherCap: 15,
      state: { kind: "program_trial", endsAt: PROGRAM_TRIAL_END, teacherCap: 15 },
    },
    configured: true,
    trialAvailable: true,
  },
  colleague: {
    label: "A colleague's view",
    access: {
      hasAccess: true,
      canManage: false,
      plan: "team",
      teacherCap: 5,
      state: { kind: "active", periodEndsAt: PERIOD_END, renews: true },
    },
    configured: true,
    trialAvailable: false,
  },
  "not-configured": {
    label: "Stripe not set up here",
    access: {
      hasAccess: false,
      canManage: true,
      plan: null,
      teacherCap: 10,
      state: { kind: "none", status: null },
    },
    configured: false,
    trialAvailable: true,
  },
} as const satisfies Record<string, BillingFixture>;

export type BillingFixtureName = keyof typeof BILLING_FIXTURES;

export const BILLING_FIXTURE_NAMES = Object.keys(BILLING_FIXTURES) as BillingFixtureName[];

export function parseBillingFixture(value: unknown): BillingFixtureName {
  return typeof value === "string" && value in BILLING_FIXTURES
    ? (value as BillingFixtureName)
    : "start-trial";
}
