import type { Metadata } from "next";
import Link from "next/link";
import { ReadingWidth } from "@/components/authoring/PageWidth";
import { AddPersonForm } from "@/components/owner/AddPersonForm";
import { FreeAccessList } from "@/components/owner/FreeAccessList";
import { PeopleList } from "@/components/owner/PeopleList";
import { buttonClasses } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";
import { PageHeader, SECTION_HEADING_CLASSES } from "@/components/ui/PageHeader";
import { fieldClasses } from "@/components/ui/fieldClasses";
import { textLinkClasses } from "@/components/ui/TextLink";
import type { FreeGrant, FreeGrantSummary } from "@/lib/owner/freeAccessState";
import { requireOwner } from "@/lib/owner/gate";
import { OWNER_PEOPLE_PATH } from "@/lib/owner/paths";
import {
  PEOPLE_PAGE_SIZE,
  parsePeoplePage,
  parsePeopleSearch,
  toPerson,
  type Person,
} from "@/lib/owner/people";
import { createOwnerStore } from "@/lib/supabase/owner";
import { createOwnerGrantStore } from "@/lib/supabase/ownerGrants";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import {
  addPersonAction,
  freeAccessAction,
  personAction,
  personHistoryAction,
  sendInviteAgainAction,
} from "./actions";

export const metadata: Metadata = { title: "People" };

// Every account's address: read per request, never from a cache.
export const dynamic = "force-dynamic";

async function readPeople(
  owner: string,
  search: string,
  page: number,
): Promise<{ people: Person[]; total: number } | null> {
  try {
    const { rows, total } = await createOwnerStore(createSupabaseServiceClient()).listPeople({
      owner,
      search,
      limit: PEOPLE_PAGE_SIZE,
      offset: (page - 1) * PEOPLE_PAGE_SIZE,
    });
    return { people: rows.map(toPerson), total };
  } catch (error) {
    const { message } = error instanceof Error ? error : { message: "unknown" };
    // The store's errors name the function and the Postgres code, never a row.
    console.error("[owner] reading the People list failed", { message });
    return null;
  }
}

async function readFreeAccess(owner: string): Promise<FreeGrant[] | null> {
  try {
    return await createOwnerGrantStore(createSupabaseServiceClient()).listFreeAccess(owner);
  } catch (error) {
    const { message } = error instanceof Error ? error : { message: "unknown" };
    console.error("[owner] reading the Free access list failed", { message });
    return null;
  }
}

/** Each workspace's active grant, for its founder's row: the first one listed, soonest end. */
function grantsByOrg(grants: readonly FreeGrant[]): Record<string, FreeGrantSummary> {
  const byOrg: Record<string, FreeGrantSummary> = {};
  for (const grant of grants) {
    byOrg[grant.orgId] ??= {
      grantId: grant.grantId,
      kind: grant.kind,
      expiresAt: grant.expiresAt,
      teacherCap: grant.teacherCap,
    };
  }
  return byOrg;
}

function pageHref(search: string, page: number): string {
  const query = new URLSearchParams();
  if (search) query.set("q", search);
  if (page > 1) query.set("page", String(page));
  const text = query.toString();
  return text ? `${OWNER_PEOPLE_PATH}?${text}` : OWNER_PEOPLE_PATH;
}

/**
 * The owner's People page (#687, ADR 0021 §1): Add a person, then every account with its role,
 * workspace, access, confirmation, last sign-in and latest email. Platform owners only: the
 * layout and this page both answer anyone else with not found. Reading needs no recent sign-in;
 * adding does, and so does every per-person action under a row (#688) and every free access
 * action (#689); the Server Functions check it. Free access lists every active grant, soonest end
 * first, and a founder's row offers Give free access, Give a Program, Extend and Revoke.
 */
export default async function PeoplePage({ searchParams }: PageProps<"/owner/people">) {
  const owner = await requireOwner();
  const query = await searchParams;
  const search = parsePeopleSearch(query.q);
  const page = parsePeoplePage(query.page);
  const [listed, grants] = await Promise.all([
    readPeople(owner.userId, search, page),
    readFreeAccess(owner.userId),
  ]);
  const pages = listed ? Math.max(1, Math.ceil(listed.total / PEOPLE_PAGE_SIZE)) : 1;

  return (
    <ReadingWidth className="flex flex-col gap-10">
      <PageHeader label="Owner" title="People" />

      <section aria-labelledby="add-person-heading">
        <h2 id="add-person-heading" className={`mb-4 ${SECTION_HEADING_CLASSES}`}>
          Add a person
        </h2>
        <AddPersonForm action={addPersonAction} resendAction={sendInviteAgainAction} />
      </section>

      <section aria-labelledby="free-access-heading" className="flex flex-col gap-4">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4">
          <h2 id="free-access-heading" className={SECTION_HEADING_CLASSES}>
            Free access
          </h2>
          {grants ? (
            <p className="font-mono text-sm text-ink-2">
              {grants.length} {grants.length === 1 ? "workspace" : "workspaces"}
            </p>
          ) : null}
        </div>
        {grants === null ? (
          <Notice role="alert" live={false}>
            Free access could not be loaded. Reload the page to try again.
          </Notice>
        ) : (
          <FreeAccessList grants={grants} action={freeAccessAction} />
        )}
      </section>

      <section aria-labelledby="everyone-heading" className="flex flex-col gap-4">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4">
          <h2 id="everyone-heading" className={SECTION_HEADING_CLASSES}>
            Everyone
          </h2>
          {listed ? (
            <p className="font-mono text-sm text-ink-2">
              {listed.total} {listed.total === 1 ? "person" : "people"}
            </p>
          ) : null}
        </div>

        <form
          role="search"
          method="get"
          action={OWNER_PEOPLE_PATH}
          className="flex flex-wrap gap-2"
        >
          <label htmlFor="people-search" className="sr-only">
            Search by address or name
          </label>
          <input
            id="people-search"
            name="q"
            type="search"
            defaultValue={search}
            maxLength={200}
            placeholder="Address or name"
            className={fieldClasses("min-w-0 flex-[1_1_12rem] px-3 text-base")}
          />
          <button type="submit" className={buttonClasses({ variant: "secondary" })}>
            Search
          </button>
        </form>

        {listed === null ? (
          <Notice role="alert" live={false}>
            The list could not be loaded. Reload the page to try again.
          </Notice>
        ) : listed.people.length === 0 ? (
          <p role="status" className="text-ink-2">
            {search ? "Nobody matches that search." : "Nobody has an account yet."}{" "}
            {search ? (
              <Link href={OWNER_PEOPLE_PATH} className={textLinkClasses({ kind: "inline" })}>
                Clear the search
              </Link>
            ) : null}
          </p>
        ) : (
          <PeopleList
            people={listed.people}
            action={personAction}
            historyAction={personHistoryAction}
            freeAccessAction={freeAccessAction}
            grantsByOrg={grants ? grantsByOrg(grants) : {}}
          />
        )}

        {listed && pages > 1 ? (
          <nav aria-label="Pages" className="flex flex-wrap items-center justify-between gap-3">
            {page > 1 ? (
              <Link href={pageHref(search, page - 1)} className={textLinkClasses()}>
                Previous page
              </Link>
            ) : (
              <span />
            )}
            <span className="font-mono text-sm text-ink-2">
              Page {Math.min(page, pages)} of {pages}
            </span>
            {page < pages ? (
              <Link href={pageHref(search, page + 1)} className={textLinkClasses()}>
                Next page
              </Link>
            ) : (
              <span />
            )}
          </nav>
        ) : null}
      </section>
    </ReadingWidth>
  );
}
