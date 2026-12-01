import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installPopover } from "@/components/ui/testing/popover";
import type { SessionSummary } from "@/lib/supabase/sessionReport";
import { ManagedSessionList } from "./ManagedSessionList";

vi.mock("@/app/author/sessions/actions", () => ({
  renameSessionAction: vi.fn(async () => ({ ok: true, count: 1 })),
  archiveSessionsAction: vi.fn(async (ids: string[]) => ({ ok: true, count: ids.length })),
  restoreSessionsAction: vi.fn(async (ids: string[]) => ({ ok: true, count: ids.length })),
}));

// Counts row renders: every row renders exactly one SessionRowLink.
const rowRenders = vi.hoisted(() => ({ count: 0 }));
vi.mock("./SessionList", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./SessionList")>();
  return {
    ...actual,
    SessionRowLink: (props: Parameters<typeof actual.SessionRowLink>[0]) => {
      rowRenders.count += 1;
      return actual.SessionRowLink(props);
    },
  };
});

const ME = "host-me";
const session = (n: number): SessionSummary => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
  title: `Session ${n}`,
  status: "ended",
  openedAt: "2026-11-10T10:00:00Z",
  closedAt: "2026-11-10T10:30:00Z",
  participantCount: 12,
  hostId: ME,
  archivedAt: null,
});
const groups = [
  { label: "This week", sessions: Array.from({ length: 25 }, (_, i) => session(i)) },
  { label: "Earlier", sessions: Array.from({ length: 25 }, (_, i) => session(i + 25)) },
];

let uninstall = () => {};
beforeEach(() => {
  uninstall = installPopover();
  rowRenders.count = 0;
});
afterEach(() => uninstall());

describe("ManagedSessionList row renders (perf L5)", () => {
  it("re-renders only the toggled row of 50", async () => {
    const user = userEvent.setup();
    render(<ManagedSessionList groups={groups} viewerId={ME} archivedView={false} />);
    await user.click(screen.getByRole("button", { name: "Select to archive" }));

    rowRenders.count = 0;
    await user.click(screen.getByRole("checkbox", { name: "Select Session 7" }));

    expect(rowRenders.count).toBe(1);
    expect(screen.getByRole("checkbox", { name: "Select Session 7" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Select Session 8" })).not.toBeChecked();
    expect(screen.getByRole("status")).toHaveTextContent("1 selected");

    await user.click(screen.getByRole("checkbox", { name: "Select Session 7" }));
    expect(screen.getByRole("checkbox", { name: "Select Session 7" })).not.toBeChecked();
    expect(screen.getByRole("status")).toHaveTextContent("None selected");
  });

  it("still selects all 50, and archives every selected id", async () => {
    const { archiveSessionsAction } = await import("@/app/author/sessions/actions");
    const user = userEvent.setup();
    render(<ManagedSessionList groups={groups} viewerId={ME} archivedView={false} />);
    await user.click(screen.getByRole("button", { name: "Select to archive" }));
    await user.click(screen.getByRole("button", { name: "Select all 50" }));

    expect(screen.getAllByRole("checkbox").every((box) => (box as HTMLInputElement).checked)).toBe(
      true,
    );
    expect(screen.getByRole("status")).toHaveTextContent("50 selected");

    await user.click(screen.getByRole("button", { name: "Archive selected" }));
    expect(await screen.findByText("Archived 50 live sessions.")).toBeInTheDocument();
    expect(vi.mocked(archiveSessionsAction)).toHaveBeenLastCalledWith(
      groups.flatMap((group) => group.sessions.map((s) => s.id)),
    );
  });
});
