import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { roundTrips } from "@/lib/testing/roundTrips";

/**
 * Compute pass 2026-12: the reads every teacher request makes before the page's own work, counted.
 * The author layout and the library home render together, as Next renders them, with the real
 * session check (`requireAuthor`), the real billing reads, the real owner check and the real
 * welcome and profile reads. Every database call is a `trip` (see `roundTrips`), so the last wave
 * is the number of round trips in a row and the log is the number made.
 *
 * Before this pass, with billing enforced and Stripe set up: 12 round trips, 4 in a row (the token,
 * the profile, `workspace_access`, then the owner check beside the page's reads), and the
 * teacher's own profile read three times. With billing off: 11 round trips, 3 in a row, the
 * profile read three times. After: 10 round trips with the shell 3 in a row (the owner check
 * beside the profile), and 9 and 3, with one profile read. The page itself still waits for
 * `workspace_access`, which is asked only once the profile says this is a teacher (`session.test.ts`
 * pins that a student is never asked about billing).
 *
 * Only the library's own data (the folder list, the shares, the checklist) is faked as single
 * trips, as in `page.reads.test.ts`: it is not what this pass changes.
 */

// React's `cache` memoizes only inside a server render, for that request. This stands in for one
// request's scope: a memo per cached function keyed by its arguments, emptied by `newRequest()`.
const scopes = new Set<Map<string, unknown>>();
const ids = new WeakMap<object, number>();
let nextId = 0;
const keyOf = (args: unknown[]) =>
  args
    .map((arg) => {
      if (typeof arg !== "object" || arg === null) return JSON.stringify(arg);
      if (!ids.has(arg)) ids.set(arg, (nextId += 1));
      return `#${ids.get(arg)}`;
    })
    .join("|");
vi.mock("react", async (actual) => ({
  ...(await actual<typeof import("react")>()),
  cache: <A extends unknown[], R>(fn: (...args: A) => R) => {
    const memo = new Map<string, unknown>();
    scopes.add(memo);
    return (...args: A) => {
      const key = keyOf(args);
      if (!memo.has(key)) memo.set(key, fn(...args));
      return memo.get(key) as R;
    };
  },
}));
function newRequest() {
  for (const memo of scopes) memo.clear();
}

let rt = roundTrips();

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("notFound");
  },
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
  unstable_rethrow: () => {},
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));

const USER = "00000000-0000-4000-8000-0000000000aa";
const ORG = "00000000-0000-4000-8000-0000000000f1";
const PROFILE = {
  org_id: ORG,
  role: "instructor",
  display_name: "Sam Lee",
  onboarded_at: "2026-10-01T00:00:00Z",
  school_name: null,
  program_type: null,
  student_count: null,
  time_zone: null,
  profile_prompted_at: "2026-10-01T00:00:00Z",
};
const ROWS: Record<string, unknown> = {
  profiles: PROFILE,
  orgs: { self_registered: false },
  org_invites: [],
  access_grants: [],
};

/** Any query on any table: one trip when awaited, named for the table. */
function query(table: string) {
  let columns = "";
  const answer = () =>
    rt.trip(`${table}${columns ? `(${columns})` : ""}`, { data: ROWS[table] ?? null, error: null });
  const builder: Record<string, unknown> = {
    select: (picked: string) => {
      columns = picked;
      return builder;
    },
    maybeSingle: answer,
    single: answer,
    then: (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) =>
      answer().then(resolve, reject),
  };
  for (const step of ["eq", "in", "is", "order", "limit", "not", "neq", "gte", "lte"]) {
    builder[step] = () => builder;
  }
  return builder;
}
const supabase = {
  auth: {
    getClaims: () =>
      rt.trip("claims", { data: { claims: { sub: USER, email: "sam@example.test" } } }),
  },
  from: query,
  rpc: (name: string) =>
    rt.trip(name, { data: name === "is_platform_owner" ? false : [], error: null }),
};
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: async () => supabase }));
vi.mock("@/lib/supabase/service", () => ({ createSupabaseServiceClient: () => supabase }));

vi.mock("@/lib/authoring/libraryData", () => ({
  readLibrary: () =>
    rt.trip("library", {
      ready: true,
      folders: [],
      quizzes: [{ id: "00000000-0000-4000-8000-0000000000b1", name: "Cardiac", itemCount: 3 }],
    }),
}));
vi.mock("@/lib/authoring/banks", () => ({ listBanks: () => rt.trip("listBanks", []) }));
vi.mock("@/lib/supabase/practiceShares", () => ({
  listSharedClassNamesByBank: () => rt.trip("shares", new Map()),
}));
vi.mock("@/lib/onboarding/progress", async (original) => ({
  ...(await original<typeof import("@/lib/onboarding/progress")>()),
  readOrgProgress: () => rt.trip("checklist", null),
}));

const action = () => vi.fn();
vi.mock("@/app/author/actions", () => ({ createBank: action(), signOut: action() }));
vi.mock("@/app/author/libraryActions", () => ({
  createLibraryFolderAction: action(),
  createQuizInFolderAction: action(),
  deleteLibraryFolderAction: action(),
  moveQuizzesAction: action(),
  renameLibraryFolderAction: action(),
}));
vi.mock("@/app/author/onboardingActions", () => ({
  hideGetStarted: action(),
  importSample: action(),
  markOnboarded: action(),
}));
vi.mock("@/app/author/profilePromptActions", () => ({ answerProfilePrompt: action() }));
vi.mock("@/app/sign-in/actions", () => ({ resendConfirmation: action() }));
vi.mock("@/app/live/actions", () => ({ startLiveSession: action() }));

const { default: AuthorLayout } = await import("./layout");
const { default: AuthorHomePage } = await import("./page");

/** One request: the layout and the library home, rendered together. */
const render = () =>
  rt.run(() =>
    Promise.all([
      AuthorLayout({ children: null } as never),
      AuthorHomePage({ searchParams: Promise.resolve({}) } as never),
    ]),
  );

const profileReads = () => rt.log.filter((trip) => trip.name.startsWith("profiles"));
/** The reads the shell makes, before and beside the page's own. */
const SHELL = ["claims", "profiles", "workspace_access", "is_platform_owner"];
/** The deepest wave a shell read first started in (the page asks for the claims again itself). */
const shellWaves = () =>
  Math.max(...SHELL.map((name) => rt.log.find((trip) => trip.name.startsWith(name))?.wave ?? 0));

beforeEach(() => {
  newRequest();
  rt = roundTrips();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("a teacher request's shell reads (compute pass 2026-12)", () => {
  it("with billing enforced and Stripe set up: the shell is 3 trips in a row, not 4", async () => {
    vi.stubEnv("BILLING_ENFORCED", "true");
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_shell");
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_shell");
    const result = await render();
    expect(result.ok).toBe(true);
    // The token; then the profile and the menu's owner check together; then workspace_access,
    // which is still asked only once the profile says this is a teacher.
    expect(rt.waveOf("claims")).toBe(1);
    expect(rt.waveOf("is_platform_owner")).toBe(2);
    expect(rt.waveOf("workspace_access")).toBe(3);
    expect(shellWaves()).toBe(3);
    expect(rt.log.filter((trip) => trip.name === "workspace_access")).toHaveLength(1);
    // The teacher's own profile is read once, with every column the three callers need.
    expect(profileReads()).toHaveLength(1);
    expect(result.waves).toBe(4);
    expect(rt.log).toHaveLength(10);
  });

  it("with billing off: no billing read, and still one profile read", async () => {
    const result = await render();
    expect(result.ok).toBe(true);
    expect(rt.waveOf("workspace_access")).toBeUndefined();
    expect(rt.waveOf("is_platform_owner")).toBe(2);
    expect(shellWaves()).toBe(2);
    expect(profileReads()).toHaveLength(1);
    expect(result.waves).toBe(3);
    expect(rt.log).toHaveLength(9);
  });
});
