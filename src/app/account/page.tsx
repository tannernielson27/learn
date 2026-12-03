/*
 * THE ACCOUNT PAGE'S SECTION CONTRACT (#702; also src/components/account/README.md)
 *
 * - A section is one server component, sync or async, in
 *   `src/components/account/sections/<Name>Section.tsx`, taking `AccountSectionProps`
 *   ({ viewer, demo }) and reading anything else it needs itself. It renders its body only; the
 *   page draws its <section>, its h2 and its side-nav link from the list. Return null to leave the
 *   whole section out for this person.
 * - The list is `ACCOUNT_SECTIONS` in `./sections.ts`: `{ id, title, audience, component }`, with
 *   audience "all" | "teacher" | "student". Adding a section is one file plus one entry there.
 * - A section with parts uses `AccountSubBlock` (`@/components/account/AccountSubBlock`): an h3
 *   and a body, one per part (Password; later Devices, Google; Export, Delete).
 */
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { renderAccountSections } from "@/components/account/accountSection";
import { AccountSettings } from "@/components/account/AccountSettings";
import { ACCOUNT_PATH } from "@/lib/auth/accountPaths";
import { readDemoAccount } from "@/lib/auth/demoAccount";
import { landingEntry } from "@/lib/auth/landing";
import { readViewer } from "@/lib/classes/viewer";
import { ACCOUNT_SECTIONS } from "./sections";

export const metadata: Metadata = { title: "Your account" };

/**
 * A signed-in person's own settings (#358, #702), in sections listed in `./sections.ts`. The
 * header's Account link comes here, whatever the person's role.
 */
export default async function AccountPage() {
  const viewer = await readViewer();
  if (viewer.status === "signed_out") {
    redirect(`/sign-in?next=${encodeURIComponent(ACCOUNT_PATH)}`);
  }
  const demo = readDemoAccount()?.email === viewer.email.toLowerCase();
  const sections = await renderAccountSections(ACCOUNT_SECTIONS, { viewer, demo });
  const { href, label } = landingEntry(viewer);

  return <AccountSettings email={viewer.email} sections={sections} home={{ href, label }} />;
}
