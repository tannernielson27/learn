import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { Person } from "@/lib/owner/people";
import { PeopleList } from "./PeopleList";

const ADA: Person = {
  profileId: "p1",
  email: "ada@school.edu",
  displayName: "Ada <b>Lovelace</b>",
  role: "instructor",
  workspace: { id: "o1", name: "LeaRN", shared: true },
  access: { source: "exempt", plan: "legacy", status: null, endsAt: null },
  emailConfirmed: false,
  createdAt: "2026-12-01T10:00:00Z",
  lastSignInAt: null,
  lastEmail: { kind: "owner_invite", status: "bounced", at: "2026-12-02T10:00:00Z" },
};

const NOBODY: Person = {
  ...ADA,
  profileId: "p2",
  email: "new@school.edu",
  displayName: null,
  role: null,
  workspace: null,
  access: null,
  emailConfirmed: true,
  lastSignInAt: "2026-12-03T08:00:00Z",
  lastEmail: null,
};

describe("PeopleList", () => {
  it("lists each person with every column the owner reads", () => {
    render(<PeopleList people={[ADA, NOBODY]} />);
    const rows = within(screen.getByRole("list", { name: "People" })).getAllByRole("listitem");
    expect(rows).toHaveLength(2);

    const ada = rows[0]!;
    // A name is text, never markup.
    expect(ada).toHaveTextContent("Ada <b>Lovelace</b>");
    expect(ada.querySelector("b")).toBeNull();
    expect(ada).toHaveTextContent("ada@school.edu");
    expect(ada).toHaveTextContent("RoleTeacher");
    expect(ada).toHaveTextContent("WorkspaceLeaRN (shared)");
    expect(ada).toHaveTextContent("AccessFree access");
    expect(ada).toHaveTextContent("ConfirmedNot yet");
    expect(ada).toHaveTextContent("Signed upDec 1, 2026");
    expect(ada).toHaveTextContent("Last sign-inNever");
    expect(ada).toHaveTextContent("Last emailAdded by the owner, bounced, Dec 2, 2026");

    const nobody = rows[1]!;
    expect(nobody).toHaveTextContent("new@school.edu");
    expect(nobody).toHaveTextContent("RoleNo role yet");
    expect(nobody).toHaveTextContent("WorkspaceNone");
    expect(nobody).toHaveTextContent("AccessNo workspace");
    expect(nobody).toHaveTextContent("ConfirmedYes");
    expect(nobody).toHaveTextContent("Last sign-inDec 3, 2026");
    expect(nobody).toHaveTextContent("Last emailNone");
  });

  it("has no actions without them, and each row's own actions with them (#688)", async () => {
    const { unmount } = render(<PeopleList people={[ADA]} />);
    expect(screen.queryByRole("button", { name: /Actions for/ })).not.toBeInTheDocument();
    unmount();

    render(
      <PeopleList
        people={[ADA, NOBODY]}
        action={vi.fn(async () => ({ status: "idle" as const }))}
        historyAction={vi.fn(async () => ({ status: "loaded" as const, entries: [] }))}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Actions for Ada <b>Lovelace</b>" }));
    const adas = screen.getByRole("group", { name: "Actions for Ada <b>Lovelace</b>" });
    // A teacher in the shared workspace whose last email bounced.
    expect(
      within(adas).getByRole("button", { name: "Remove from the shared workspace" }),
    ).toBeVisible();
    expect(within(adas).getByRole("button", { name: "Clear do-not-send" })).toBeVisible();

    await userEvent.click(screen.getByRole("button", { name: "Actions for new@school.edu" }));
    const nobodys = screen.getByRole("group", { name: "Actions for new@school.edu" });
    expect(
      within(nobodys)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Send sign-in link", "Send password reset"]);
  });
});
