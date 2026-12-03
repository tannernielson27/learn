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
  // #704: the Email section's other two states.
  "email-pending": {
    label: "A student whose sign-in email change waits for both links",
    role: "student",
    owner: false,
  },
  "no-password": { label: "A student with no password", role: "student", owner: false },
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

/**
 * Answers `workspace_access()`, the viewer's own profile row (#703) and `auth.getUser()` from the
 * fixture; the account page reads nothing else. The user says whether a sign-in email change is
 * waiting and whether the account has a password (#704).
 */
function fixtureClient(
  name: AccountFixture,
  owner: boolean,
  role: SignedInViewer["role"],
): SignedInViewer["supabase"] {
  const row = { has_access: true, is_founder: owner, plan: "team", teacher_cap: 5 };
  const profile = { data: fixtureProfile(role), error: null };
  const query = { select: () => query, eq: () => query, maybeSingle: async () => profile };
  const user = {
    id: "00000000-0000-4000-8000-0000000000a1",
    identities: [{ provider: name === "no-password" ? "google" : "email" }],
    new_email: name === "email-pending" ? "ana.reyes@hospital.example.org" : undefined,
  };
  return {
    rpc: async () => ({ data: [row], error: null }),
    from: () => query,
    auth: { getUser: async () => ({ data: { user }, error: null }) },
  } as unknown as SignedInViewer["supabase"];
}

export default async function AccountGallery({ searchParams }: PageProps<"/gallery/account">) {
  const name = parseAccount((await searchParams).account);
  const fixture = ACCOUNTS[name];
  const viewer: SignedInViewer = {
    status: "signed_in",
    supabase: fixtureClient(name, fixture.owner, fixture.role),
    userId: "00000000-0000-4000-8000-0000000000a1",
    email: name === "demo" ? "demo@learn.test" : "ana.reyes@nursing.example.edu",
    role: fixture.role,
    displayName: name === "demo" ? "Demo teacher" : "Ana Reyes",
  };
  const sections = await renderAccountSections(ACCOUNT_SECTIONS, { viewer, demo: name === "demo" });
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
