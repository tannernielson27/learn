import type { Database } from "@/lib/supabase/database.types";
import { STUDENT_HOME } from "@/lib/classes/classes";
import { SIGN_UP_PATH, WELCOME_PATH } from "./accountPaths";
import { DEFAULT_AFTER_SIGN_IN } from "./nextPath";

type OrgRole = Database["public"]["Enums"]["org_role"];

/** Who is looking at the landing page, as far as picking its first link needs to know. */
export type LandingVisitor =
  { status: "signed_out" } | { status: "signed_in"; role: OrgRole | null };

export interface LandingLink {
  href: string;
  label: string;
}

export interface LandingEntry extends LandingLink {
  /** A second way in, drawn beside the first: Sign in, for a visitor. */
  also?: LandingLink;
}

/**
 * The landing page's first link (#264). A visitor is offered an account, with Sign in beside it
 * (#366, ADR 0009: sign-up is open), named for what it starts: the free trial (#563). Anyone
 * already signed in is offered their own home instead, so the page never asks a signed-in
 * instructor to sign in again. An account with no role goes to the welcome page (#362), where it
 * joins a class or sets up a workspace.
 */
export function landingEntry(visitor: LandingVisitor): LandingEntry {
  if (visitor.status === "signed_out") {
    return {
      href: SIGN_UP_PATH,
      label: "Start your free trial",
      also: { href: "/sign-in", label: "Sign in" },
    };
  }
  switch (visitor.role) {
    case "instructor":
    case "admin":
      return { href: "/author", label: "Go to your quizzes" };
    case "student":
      return { href: STUDENT_HOME, label: "Go to your classes" };
    default:
      return { href: WELCOME_PATH, label: "Get started" };
  }
}

/**
 * Where a signed-in person belongs when a page is not for them (#361): sign-up for someone who has
 * an account, the welcome page for someone who has a role. An account with no role belongs on the
 * welcome page, which is where open sign-up leaves it.
 */
export function signedInHome(role: OrgRole | null): string {
  if (role === "instructor" || role === "admin") return "/author";
  return role === "student" ? STUDENT_HOME : WELCOME_PATH;
}

/**
 * Where to go once someone has signed in (#363). A `next` they asked for wins. With none, `target`
 * is the default, authoring, which is only right for an author: a student sent there is bounced to
 * the student home, and an account with no role to the welcome page. This names that home at once,
 * so they get there in one navigation. It changes nothing about who may open what: the answer is
 * always where authoring would have sent them anyway.
 */
export function afterSignInPath(target: string, role: OrgRole | null): string {
  return target === DEFAULT_AFTER_SIGN_IN ? signedInHome(role) : target;
}

/** What the prerendered landing and pricing pages draw first: the visitor's entry. */
export const VISITOR_ENTRY: LandingEntry = landingEntry({ status: "signed_out" });

/** Where the browser asks for a signed-in visitor's entry (`src/app/api/landing-entry`). */
export const LANDING_ENTRY_PATH = "/api/landing-entry";

const KNOWN_ENTRIES: readonly LandingEntry[] = [
  VISITOR_ENTRY,
  ...(["instructor", "admin", "student", null] as const).map((role) =>
    landingEntry({ status: "signed_in", role }),
  ),
];

const sameLink = (a: unknown, b: LandingLink | undefined): boolean => {
  if (b === undefined) return a === undefined;
  if (typeof a !== "object" || a === null) return false;
  const link = a as Record<string, unknown>;
  return link.href === b.href && link.label === b.label;
};

/**
 * The entry the browser was sent back, if it is one `landingEntry` can name; otherwise null, and
 * the page keeps the visitor's entry. So whatever comes back, a link only ever goes where it
 * would have gone when the page was rendered for that visitor on the server.
 */
export function parseLandingEntry(value: unknown): LandingEntry | null {
  if (typeof value !== "object" || value === null) return null;
  const body = value as Record<string, unknown>;
  return (
    KNOWN_ENTRIES.find((entry) => sameLink(body, entry) && sameLink(body.also, entry.also)) ?? null
  );
}
