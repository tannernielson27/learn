import { ACCOUNT_SECTIONS } from "@/app/account/sections";
import { renderAccountSections } from "@/components/account/accountSection";
import { AccountSettings } from "@/components/account/AccountSettings";
import { landingEntry } from "@/lib/auth/landing";
import type { SignedInViewer } from "@/lib/classes/viewer";

/**
 * The account page (`/account`, #702) for each kind of account, from the real section list with
 * no database behind it, so the screenshot suite covers the sections stacked at 375px and the side
 * navigation from 1024px. `?account=` picks one. The name and profile forms post to the real Server
 * Functions, which find nobody signed in and send the browser to sign in.
 *
 * Opened by URL, not from the gallery nav, as `/gallery/class-page` is: a nav entry would change
 * the sidebar in every full-page gallery baseline.
 */
const ACCOUNTS = {
  owner: { label: "The teacher who started the workspace", role: "instructor", owner: true },
  teacher: { label: "A teacher invited to a workspace", role: "instructor", owner: false },
  student: { label: "A student", role: "student", owner: false },
  demo: { label: "The shared demo account", role: "instructor", owner: false },
  "demo-student": { label: "The shared demo account, as a student", role: "student", owner: false },
} as const satisfies Record<
  string,
  { label: string; role: SignedInViewer["role"]; owner: boolean }
>;

type AccountFixture = keyof typeof ACCOUNTS;

function parseAccount(value: string | string[] | undefined): AccountFixture {
  return typeof value === "string" && value in ACCOUNTS ? (value as AccountFixture) : "owner";
}

/** The Profile section's fields (#703): a teacher's school and time zone, a student's zone. */
function fixtureProfile(role: SignedInViewer["role"]) {
  const teacher = role === "instructor" || role === "admin";
  return {
    school_name: teacher ? "Westfield College of Nursing" : null,
    program_type: teacher ? "bsn" : null,
    student_count: teacher ? "25_to_100" : null,
    time_zone: "America/Denver",
    profile_prompted_at: "2026-12-08T15:00:00Z",
  };
}

/** A student's classes for Your classes (#709), as `my_classes()` returns them. */
const CLASSES = [
  {
    class_id: "00000000-0000-4000-8000-0000000000c1",
    class_name: "NUR 201 Fundamentals",
    joined_at: "2026-08-24T15:00:00Z",
    time_zone: "America/Denver",
    workspace_name: "Riverside School of Nursing",
    workspace_number: 1,
  },
  {
    class_id: "00000000-0000-4000-8000-0000000000c2",
    class_name: "NUR 310 Adult Health II",
    joined_at: "2026-09-02T15:00:00Z",
    time_zone: "America/Denver",
    workspace_name: "Hillcrest College",
    workspace_number: 2,
  },
];

/**
 * Answers `workspace_access()`, `my_classes()` (#709) and the viewer's own profile row (#703)
 * from the fixture; the account page reads nothing else.
 */
function fixtureClient(owner: boolean, role: SignedInViewer["role"]): SignedInViewer["supabase"] {
  const row = { has_access: true, is_founder: owner, plan: "team", teacher_cap: 5 };
  const profile = { data: fixtureProfile(role), error: null };
  const query = { select: () => query, eq: () => query, maybeSingle: async () => profile };
  return {
    rpc: async (fn: string) =>
      fn === "my_classes" ? { data: CLASSES, error: null } : { data: [row], error: null },
    from: () => query,
  } as unknown as SignedInViewer["supabase"];
}

export default async function AccountGallery({ searchParams }: PageProps<"/gallery/account">) {
  const name = parseAccount((await searchParams).account);
  const fixture = ACCOUNTS[name];
  const demo = name === "demo" || name === "demo-student";
  const viewer: SignedInViewer = {
    status: "signed_in",
    supabase: fixtureClient(fixture.owner, fixture.role),
    userId: "00000000-0000-4000-8000-0000000000a1",
    email: demo ? "demo@learn.test" : "ana.reyes@nursing.example.edu",
    role: fixture.role,
    displayName: demo ? "Demo teacher" : "Ana Reyes",
  };
  const sections = await renderAccountSections(ACCOUNT_SECTIONS, { viewer, demo });
  const { href, label } = landingEntry(viewer);

  return (
    <article>
      <p className="eyebrow">Composites</p>
      {/* Not a heading: "Your account" is this screen's h1, as it is on the real page. */}
      <p className="mt-2 text-2xl font-semibold">Account page</p>
      <p className="mt-2 mb-8 max-w-prose text-ink-2">{fixture.label}.</p>
      <div data-testid="account-demo" className="-mx-5 flex sm:-mx-8 lg:-mx-12">
        <AccountSettings
          email={viewer.email}
          sections={sections}
          home={{ href, label }}
          landmark={false}
        />
      </div>
    </article>
  );
}
