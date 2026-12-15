// Which links Next prefetches (2026-12 compute pass, C1). A prefetch of a dynamic route with no
// loading.tsx above it carries the route tree and no page data, yet costs a proxy call and a
// function call, so those links say `prefetch={false}` (NO_EMPTY_PREFETCH). Links whose target
// draws a loading skeleton (TeacherNav) or is a static page keep Next's default: the landing page
// and pricing among them since they are prerendered.
//
// `next/link` is stood in for by an anchor that records the prefetch it was given, so each test can
// count, per screen, the distinct targets that would still be prefetched.
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GalleryNav } from "@/app/gallery/nav";
import { ActiveFilters } from "@/components/authoring/ActiveFilters";
import { ArchiveViewSwitch } from "@/components/authoring/ArchiveViewSwitch";
import { BankList } from "@/components/authoring/BankList";
import { BankSearchForm } from "@/components/authoring/BankSearchForm";
import { CaseStudyList } from "@/components/authoring/CaseStudyList";
import { Breadcrumbs, FolderBreadcrumbs } from "@/components/authoring/FolderBreadcrumbs";
import { FolderTree } from "@/components/authoring/FolderTree";
import { ItemList } from "@/components/authoring/ItemList";
import { LibraryRail } from "@/components/authoring/LibraryRail";
import { Pager } from "@/components/authoring/Pager";
import { QuizPageHeader } from "@/components/authoring/QuizPageHeader";
import { QuizSidePanel } from "@/components/authoring/QuizSidePanel";
import { NeedsALookLink } from "@/components/authoring/results/NeedsALookLink";
import { TagFilterBar } from "@/components/authoring/TagFilterBar";
import { TeacherNav } from "@/components/authoring/TeacherNav";
import { ClassList } from "@/components/classes/ClassList";
import { StudentHome, type StudentHomeProps } from "@/components/learn/StudentHome";
import { SessionList } from "@/components/live/report/SessionList";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SignUpConsent } from "@/components/site/SignUpConsent";
import { StatusLinks } from "@/components/status/StatusLinks";
import { HelpNav } from "@/components/help/HelpNav";
import { PRIVACY_PATH, TERMS_PATH } from "@/lib/site/links";
import { NO_BANK_FILTER } from "@/lib/authoring/bankSearch";
import type { FolderView } from "@/lib/authoring/folders";
import { libraryRail } from "@/lib/authoring/libraryFolders";
import {
  QUIZ_FIXTURE_CASE_STUDIES,
  QUIZ_FIXTURE_ID,
  QUIZ_FIXTURE_ITEMS,
  QUIZ_FIXTURE_NAME,
} from "@/lib/authoring/quizPageFixture";
import { bankViewHref, tagFacets, toggleLook } from "@/lib/authoring/tagFilter";
import {
  HOME_FIXTURE_ASSIGNMENTS,
  HOME_FIXTURE_CLASSES,
  HOME_FIXTURE_HISTORY,
  HOME_FIXTURE_LIVE,
  HOME_FIXTURE_PRACTICE,
  HOME_FIXTURE_PROGRESS,
  HOME_FIXTURE_STEPS,
} from "@/lib/learn/studentHomeFixture";

vi.mock("next/link", () => ({
  default: ({
    href,
    prefetch,
    children,
    ...rest
  }: {
    href: string;
    prefetch?: boolean | "auto" | null;
    children?: ReactNode;
  }) => (
    <a href={href} data-prefetch={prefetch === undefined ? "default" : String(prefetch)} {...rest}>
      {children}
    </a>
  ),
}));

let pathname = "/gallery";
vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/app/join/codeActions", () => ({ openJoinCode: vi.fn() }));

beforeEach(() => {
  pathname = "/gallery";
});

const links = (root: ParentNode = document.body): HTMLAnchorElement[] => [
  ...root.querySelectorAll<HTMLAnchorElement>("a[data-prefetch]"),
];

/** The distinct targets still prefetched: the number each screen is counted by. */
const prefetched = (root?: ParentNode): string[] => [
  ...new Set(
    links(root)
      .filter((link) => link.dataset.prefetch !== "false")
      .map((link) => link.getAttribute("href")!),
  ),
];

function expectNoPrefetch(root?: ParentNode) {
  const found = links(root);
  expect(found.length).toBeGreaterThan(0);
  expect(prefetched(root)).toEqual([]);
}

const ALL: FolderView = { kind: "all" };
const BANK = QUIZ_FIXTURE_ID;
const TEN_QUESTIONS = Array.from({ length: 10 }, (_, index) => ({
  ...QUIZ_FIXTURE_ITEMS[index % QUIZ_FIXTURE_ITEMS.length]!,
  id: `00000000-0000-4000-8000-00000000c1${String(index).padStart(2, "0")}`,
}));
const FIVE_QUIZZES = Array.from({ length: 5 }, (_, index) => ({
  id: `00000000-0000-4000-8000-00000000b1${String(index).padStart(2, "0")}`,
  name: `Quiz ${index + 1}`,
  itemCount: 10,
  updatedAt: "2026-11-12T15:00:00Z",
}));
const FIVE_ROWS: StudentHomeProps = {
  classes: HOME_FIXTURE_CLASSES,
  assignments: HOME_FIXTURE_ASSIGNMENTS,
  progress: HOME_FIXTURE_PROGRESS,
  practice: HOME_FIXTURE_PRACTICE,
  history: HOME_FIXTURE_HISTORY,
  steps: HOME_FIXTURE_STEPS,
  live: HOME_FIXTURE_LIVE,
  joinClass: vi.fn(async () => ({ status: "idle" as const })),
};
const nothing = async () => {};
const SESSION = {
  title: "Monday warm-up",
  openedAt: "2026-11-09T16:30:00Z",
  closedAt: null,
  participantCount: 30,
};

/** What the bank page draws that holds links, as src/app/author/banks/[bankId]/page.tsx draws it. */
function QuizPageLinks() {
  const facets = tagFacets(TEN_QUESTIONS, NO_BANK_FILTER);
  return (
    <>
      <QuizPageHeader
        crumbs={
          <FolderBreadcrumbs bankId={BANK} bankName={QUIZ_FIXTURE_NAME} trail={[]} view={ALL} />
        }
        heading={QUIZ_FIXTURE_NAME}
        sharedWith={[]}
        summary={null}
        start={nothing}
        assignHref={`/author/banks/${BANK}/assign`}
        practiceHref="#practice"
      />
      <NeedsALookLink href={bankViewHref(BANK, ALL, toggleLook(NO_BANK_FILTER))} selected={false} />
      <ArchiveViewSwitch bankId={BANK} view={ALL} filter={NO_BANK_FILTER} />
      <BankSearchForm
        bankId={BANK}
        view={ALL}
        filter={NO_BANK_FILTER}
        tags={<TagFilterBar bankId={BANK} view={ALL} filter={NO_BANK_FILTER} facets={facets} />}
      />
      <ActiveFilters bankId={BANK} view={ALL} filter={NO_BANK_FILTER} matching={facets.matching} />
      <ItemList items={TEN_QUESTIONS} />
      <Pager
        page={1}
        pageCount={1}
        hrefFor={(page) => bankViewHref(BANK, ALL, NO_BANK_FILTER, page)}
      />
      <QuizSidePanel
        newQuestionHref={`/author/banks/${BANK}/new`}
        newCaseStudy={null}
        aiImportHref={`/author/banks/${BANK}/ai-import`}
        more={null}
      />
    </>
  );
}

// Distinct dynamic targets prefetched per screen, counted by these tests before the change:
// gallery 22, quiz page with 10 questions 33, library home with 5 quizzes 10, student home with
// 5 rows 5. After: 0, 4, 4 and 0, the four being TeacherNav's.
describe("prefetched dynamic targets per screen", () => {
  it("gallery page: the nav prefetches none of its 22 dynamic links", () => {
    render(<GalleryNav />);
    expect(links()).toHaveLength(22);
    expect(prefetched()).toEqual([]);
  });

  it("quiz page with 10 questions: only the teacher nav still prefetches", () => {
    pathname = `/author/banks/${BANK}`;
    render(
      <>
        <TeacherNav currentPath={pathname} />
        <QuizPageLinks />
      </>,
    );
    expect(prefetched()).toEqual([
      "/author",
      "/author/classes",
      "/author/sessions",
      "/author/workspace",
    ]);
  });

  it("library home with 5 quizzes: only the teacher nav still prefetches", () => {
    pathname = "/author";
    render(
      <>
        <TeacherNav currentPath={pathname} />
        <LibraryRail entries={libraryRail([], { kind: "all" })} />
        <BankList banks={FIVE_QUIZZES} />
      </>,
    );
    expect(prefetched()).toEqual([
      "/author",
      "/author/classes",
      "/author/sessions",
      "/author/workspace",
    ]);
  });

  it("student home with 5 rows: no row or pick-up link prefetches", () => {
    pathname = "/learn";
    render(<StudentHome {...FIVE_ROWS} />);
    expect(screen.getAllByRole("listitem").length).toBeGreaterThanOrEqual(5);
    expect(prefetched()).toEqual([]);
  });
});

describe("lists, filters and pagers do not prefetch", () => {
  it("ItemList: the editor and play links of every question", () => {
    render(<ItemList items={TEN_QUESTIONS} />);
    // Ten editor links, and a play link for each published one.
    expect(links()).toHaveLength(
      10 + TEN_QUESTIONS.filter((item) => item.status === "published").length,
    );
    expectNoPrefetch();
  });

  it("BankList", () => {
    render(<BankList banks={FIVE_QUIZZES} />);
    expect(links()).toHaveLength(5);
    expectNoPrefetch();
  });

  it("LibraryRail", () => {
    render(
      <LibraryRail
        entries={libraryRail([{ id: "f1", parentId: null, name: "Med-Surg", quizCount: 2 }], ALL)}
      />,
    );
    expectNoPrefetch();
  });

  it("CaseStudyList", () => {
    render(<CaseStudyList caseStudies={QUIZ_FIXTURE_CASE_STUDIES} />);
    expectNoPrefetch();
  });

  it("FolderTree", () => {
    render(
      <FolderTree
        bankId={BANK}
        folders={[{ id: "f1", parentId: null, name: "Week 1" }]}
        view={ALL}
      />,
    );
    expectNoPrefetch();
  });

  it("Pager", () => {
    render(
      <Pager page={2} pageCount={3} hrefFor={(page) => `/author/banks/${BANK}?page=${page}`} />,
    );
    expect(links().length).toBeGreaterThanOrEqual(2);
    expectNoPrefetch();
  });

  it("the filters: tag chips, active filters, archive switch, clear search, needs a look", () => {
    const filter = { ...NO_BANK_FILTER, tags: ["heart failure"], query: "digoxin" };
    const facets = tagFacets(TEN_QUESTIONS, filter);
    render(
      <>
        <TagFilterBar bankId={BANK} view={ALL} filter={filter} facets={facets} />
        <ActiveFilters bankId={BANK} view={ALL} filter={filter} matching={facets.matching} />
        <ArchiveViewSwitch bankId={BANK} view={ALL} filter={filter} />
        <BankSearchForm bankId={BANK} view={ALL} filter={filter} />
        <NeedsALookLink href={bankViewHref(BANK, ALL, toggleLook(filter))} selected={false} />
      </>,
    );
    expect(screen.getByRole("link", { name: "Clear search" })).toHaveAttribute(
      "data-prefetch",
      "false",
    );
    expectNoPrefetch();
  });

  it("the quiz page's header, crumbs and side panel", () => {
    render(<QuizPageLinks />);
    expect(screen.getByRole("link", { name: "Library" })).toHaveAttribute("href", "/author");
    expectNoPrefetch();
  });

  it("Breadcrumbs, guarded or not", () => {
    const crumbs = [{ label: "Cardiac", href: `/author/banks/${BANK}` }, { label: "Import" }];
    render(
      <>
        <Breadcrumbs crumbs={crumbs} />
        <Breadcrumbs crumbs={crumbs} guarded />
      </>,
    );
    expect(links()).toHaveLength(2);
    expectNoPrefetch();
  });

  it("ClassList and SessionList", () => {
    render(
      <>
        <ClassList classes={[{ id: "c1", name: "NUR 310", memberCount: 30 }]} />
        <SessionList
          sessions={[
            { ...SESSION, id: "s1", status: "ended", closedAt: "2026-11-09T17:00:00Z" },
            { ...SESSION, id: "s2", status: "running" },
          ]}
        />
      </>,
    );
    expectNoPrefetch();
  });

  it("the site header and the status pages: sign-in is a dynamic route", () => {
    render(
      <>
        <SiteHeader />
        <StatusLinks />
      </>,
    );
    expect(links()).toHaveLength(5);
    // Sign in is dynamic. Pricing and home are prerendered (2026-12 compute pass), so they and the
    // wordmark keep the default.
    expect(prefetched()).toEqual(["/", "/pricing"]);
    for (const link of screen.getAllByRole("link", { name: "Sign in" })) {
      expect(link).toHaveAttribute("data-prefetch", "false");
    }
  });
});

describe("links that keep Next's prefetch", () => {
  it("TeacherNav: three of its four targets draw a loading skeleton", () => {
    render(<TeacherNav currentPath="/author" />);
    const nav = screen.getByRole("navigation", { name: "Main" });
    const found = links(nav);
    expect(found).toHaveLength(4);
    for (const link of found) expect(link).toHaveAttribute("data-prefetch", "default");
  });

  it("the landing page and pricing, prerendered since the 2026-12 compute pass", () => {
    render(
      <>
        <SiteHeader />
        <StatusLinks />
      </>,
    );
    for (const name of ["Pricing", "Go to the home page"]) {
      expect(screen.getByRole("link", { name })).toHaveAttribute("data-prefetch", "default");
    }
  });

  it("static pages: the help guides and the terms and privacy links", () => {
    render(
      <>
        <HelpNav />
        <SignUpConsent />
      </>,
    );
    const found = links();
    expect(found.map((link) => link.getAttribute("href"))).toEqual(
      expect.arrayContaining([
        "/help",
        "/help/instructor",
        "/help/items",
        TERMS_PATH,
        PRIVACY_PATH,
      ]),
    );
    for (const link of found) expect(link).toHaveAttribute("data-prefetch", "default");
  });
});
