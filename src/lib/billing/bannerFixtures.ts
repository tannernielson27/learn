/**
 * The billing banner's states (#522), for its component tests, the gallery
 * (`/gallery/billing-banner`) and the screenshots. Each is what `billingBanner` makes of one
 * workspace state at a fixed `now`, so the dates never drift. Nothing about any real workspace.
 */
import type { WorkspaceAccess } from "./access";
import { billingBanner, type BillingBanner, type BillingBannerOptions } from "./banner";

/** 3 November 2026, 10:00 in Mountain time. */
export const BANNER_FIXTURE_NOW = new Date("2026-11-03T17:00:00Z");

interface BannerFixture {
  label: string;
  access: WorkspaceAccess;
  hadGrant: boolean;
}

const TRIAL_END = "2026-11-05T17:00:00Z";
const PERIOD_END = "2026-11-08T17:00:00Z";
// Three Mountain days after `now`: "ends in 3 days" (#665).
const GRANT_END = "2026-11-06T17:00:00Z";

const FIXTURES = {
  "trial-ending": {
    label: "Free trial ends within 3 days",
    access: {
      hasAccess: true,
      canManage: true,
      plan: "team",
      teacherCap: 5,
      state: { kind: "trial", endsAt: TRIAL_END, convertsToPaid: true },
    },
    hadGrant: false,
  },
  "trial-ending-colleague": {
    label: "Free trial ends within 3 days, a colleague's view",
    access: {
      hasAccess: true,
      canManage: false,
      plan: "team",
      teacherCap: 5,
      state: { kind: "trial", endsAt: TRIAL_END, convertsToPaid: true },
    },
    hadGrant: false,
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
    hadGrant: false,
  },
  "payment-failed-colleague": {
    label: "Payment failed, a colleague's view",
    access: {
      hasAccess: true,
      canManage: false,
      plan: "team",
      teacherCap: 5,
      state: { kind: "payment_failed", periodEndsAt: PERIOD_END },
    },
    hadGrant: false,
  },
  "subscription-ending": {
    label: "Subscription ends within 7 days",
    access: {
      hasAccess: true,
      canManage: true,
      plan: "team",
      teacherCap: 5,
      state: { kind: "active", periodEndsAt: PERIOD_END, renews: false },
    },
    hadGrant: false,
  },
  "access-ended": {
    label: "Free access has ended",
    access: {
      hasAccess: false,
      canManage: true,
      plan: null,
      teacherCap: 10,
      state: { kind: "none", status: null },
    },
    hadGrant: true,
  },
  "access-ended-colleague": {
    label: "Free access has ended, a colleague's view",
    access: {
      hasAccess: false,
      canManage: false,
      plan: null,
      teacherCap: 10,
      state: { kind: "none", status: null },
    },
    hadGrant: true,
  },
  "not-subscribed": {
    label: "Never had a subscription, billing enforced",
    access: {
      hasAccess: false,
      canManage: true,
      plan: null,
      teacherCap: 10,
      state: { kind: "none", status: null },
    },
    hadGrant: false,
  },
  "not-subscribed-colleague": {
    label: "Never had a subscription, billing enforced, a colleague's view",
    access: {
      hasAccess: false,
      canManage: false,
      plan: null,
      teacherCap: 10,
      state: { kind: "none", status: null },
    },
    hadGrant: false,
  },
  "subscription-ended": {
    label: "Subscription has ended, billing enforced",
    access: {
      hasAccess: false,
      canManage: true,
      plan: null,
      teacherCap: 10,
      state: { kind: "none", status: "canceled" },
    },
    hadGrant: false,
  },
  "subscription-ended-colleague": {
    label: "Subscription has ended, billing enforced, a colleague's view",
    access: {
      hasAccess: false,
      canManage: false,
      plan: null,
      teacherCap: 10,
      state: { kind: "none", status: "canceled" },
    },
    hadGrant: false,
  },
  "semester-ending": {
    label: "Semester pass ends within 7 days",
    access: {
      hasAccess: true,
      canManage: true,
      plan: "team",
      teacherCap: 5,
      state: { kind: "semester", endsAt: GRANT_END, teacherCap: 5 },
    },
    hadGrant: false,
  },
  "semester-ending-colleague": {
    label: "Semester pass ends within 7 days, a colleague's view",
    access: {
      hasAccess: true,
      canManage: false,
      plan: "team",
      teacherCap: 5,
      state: { kind: "semester", endsAt: GRANT_END, teacherCap: 5 },
    },
    hadGrant: false,
  },
  "program-trial-ending": {
    label: "Program trial ends within 7 days",
    access: {
      hasAccess: true,
      canManage: true,
      plan: "program",
      teacherCap: 15,
      state: { kind: "program_trial", endsAt: GRANT_END, teacherCap: 15 },
    },
    hadGrant: false,
  },
  "program-trial-ending-colleague": {
    label: "Program trial ends within 7 days, a colleague's view",
    access: {
      hasAccess: true,
      canManage: false,
      plan: "program",
      teacherCap: 15,
      state: { kind: "program_trial", endsAt: GRANT_END, teacherCap: 15 },
    },
    hadGrant: false,
  },
} as const satisfies Record<string, BannerFixture>;

export type BannerFixtureName = keyof typeof FIXTURES;

export const BANNER_FIXTURE_NAMES = Object.keys(FIXTURES) as BannerFixtureName[];

export function bannerFixtureLabel(name: BannerFixtureName): string {
  return FIXTURES[name].label;
}

/** The banner a fixture draws. Never null: every fixture is a state that has one. */
export function bannerFixture(name: BannerFixtureName): BillingBanner {
  const fixture: BannerFixture = FIXTURES[name];
  const options: BillingBannerOptions = {
    now: BANNER_FIXTURE_NOW,
    configured: true,
    enforced: true,
    hadGrant: fixture.hadGrant,
  };
  const banner = billingBanner(fixture.access, options);
  if (!banner) throw new Error(`banner fixture ${name} draws no banner`);
  return banner;
}

export function parseBannerFixture(value: unknown): BannerFixtureName {
  return typeof value === "string" && value in FIXTURES
    ? (value as BannerFixtureName)
    : "trial-ending";
}
