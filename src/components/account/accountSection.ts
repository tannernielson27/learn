import type { ReactNode } from "react";
import type { SignedInViewer } from "@/lib/classes/viewer";

/**
 * The account page's sections (#702): one server component per section, listed once in
 * `src/app/account/sections.ts`. The page and its side navigation are both drawn from that list,
 * so adding a section is one new file under `sections/` plus one entry. See `README.md`.
 */

/** Who sees a section: everyone, a teacher (instructor or admin), or a student. */
export type AccountAudience = "all" | "teacher" | "student";

/** What every section is given. A section reads anything else it needs itself. */
export interface AccountSectionProps {
  viewer: SignedInViewer;
  /** The shared demo account, whose name and password stay as they are. */
  demo: boolean;
}

/**
 * A section's body: a server component, sync or async. Returning null leaves the whole section
 * (heading and nav entry) out, for a section that has nothing to say to this person.
 */
export type AccountSectionComponent = (
  props: AccountSectionProps,
) => ReactNode | Promise<ReactNode>;

export interface AccountSectionEntry {
  /** The section's anchor: `/account#<id>`. Stable, lowercase, hyphenated. */
  id: string;
  /** Its h2 and its side-nav label, in sentence case (docs/glossary.md). */
  title: string;
  audience: AccountAudience;
  component: AccountSectionComponent;
}

/** A section ready to draw: its body already rendered. */
export interface RenderedAccountSection {
  id: string;
  title: string;
  body: ReactNode;
}

/** Whether a person with this role sees a section meant for `audience`. No role: only "all". */
export function isForAudience(audience: AccountAudience, role: SignedInViewer["role"]): boolean {
  if (audience === "all") return true;
  if (audience === "teacher") return role === "instructor" || role === "admin";
  return role === "student";
}

/**
 * The sections this person sees, in the list's order, each body rendered. Bodies render in
 * parallel; a body of null drops its section. Called as functions, not elements, so an async
 * section's data is read before the page is drawn (and a unit test can render the result).
 */
export async function renderAccountSections(
  entries: readonly AccountSectionEntry[],
  props: AccountSectionProps,
): Promise<RenderedAccountSection[]> {
  const visible = entries.filter((entry) => isForAudience(entry.audience, props.viewer.role));
  const bodies = await Promise.all(visible.map((entry) => entry.component(props)));
  return visible
    .map((entry, index) => ({ id: entry.id, title: entry.title, body: bodies[index] }))
    .filter((section) => section.body !== null && section.body !== undefined);
}
