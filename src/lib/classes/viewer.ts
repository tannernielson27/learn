import { redirect } from "next/navigation";
import { DELETE_ACCOUNT_PATH } from "@/lib/account/deletion";
import { WELCOME_PATH } from "@/lib/auth/accountPaths";
import type { Database } from "@/lib/supabase/database.types";
import { readVerifiedProfile } from "@/lib/auth/verifiedProfile";
import type { createSupabaseServerClient } from "@/lib/supabase/server";
import { STUDENT_HOME } from "./classes";

type ServerClient = Awaited<ReturnType<typeof createSupabaseServerClient>>;
type OrgRole = Database["public"]["Enums"]["org_role"];

export interface SignedInViewer {
  status: "signed_in";
  supabase: ServerClient;
  userId: string;
  email: string;
  /** Null for an account nobody has given a role yet (#204). */
  role: OrgRole | null;
  /** `profiles.display_name`, or null for an account nobody has named (#358). */
  displayName: string | null;
}

export type Viewer = { status: "signed_out" } | SignedInViewer;

/**
 * Who is looking, verified: `getClaims` checks the token rather than trusting the cookie, and the
 * role comes from the viewer's own profile row, which RLS lets them read. For the student home and
 * the class invite page, which answer students, authors and visitors differently. One shared read
 * per request with the page's own check (`readVerifiedProfile`).
 *
 * An account waiting to be deleted (#708) is redirected to `/account/delete` unless the caller
 * passes `allowPendingDeletion`.
 */
export async function readViewer(
  options: { allowPendingDeletion?: boolean } = {},
): Promise<Viewer> {
  const { supabase, userId, email, profile, deletionPendingAfter } = await readVerifiedProfile();
  if (!userId) return { status: "signed_out" };
  // #708: an account waiting to be deleted is locked. Every page and Server Function that asks
  // who is looking sends it to the one screen that says when, and offers Cancel deletion. Only
  // that screen, and the landing page's first link, ask with `allowPendingDeletion`.
  if (deletionPendingAfter && !options.allowPendingDeletion) redirect(DELETE_ACCOUNT_PATH);
  return {
    status: "signed_in",
    supabase,
    userId,
    email,
    role: profile?.role ?? null,
    displayName: profile?.display_name ?? null,
  };
}

export interface StudentSession {
  supabase: ServerClient;
  userId: string;
  email: string;
}

/**
 * The student home's check. A student stays; everyone else goes to their own home: a visitor to
 * sign in (and back here), an author to authoring, an account with no role to the welcome page (#362).
 */
export async function requireStudent(): Promise<StudentSession> {
  const viewer = await readViewer();
  if (viewer.status === "signed_out") {
    redirect(`/sign-in?next=${encodeURIComponent(STUDENT_HOME)}`);
  }
  if (viewer.role === "instructor" || viewer.role === "admin") redirect("/author");
  if (viewer.role !== "student") redirect(WELCOME_PATH);
  const { supabase, userId, email } = viewer;
  return { supabase, userId, email };
}
