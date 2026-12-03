import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { FreeGrant } from "@/lib/owner/freeAccessState";
import { FreeAccessList } from "./FreeAccessList";

const PROGRAM: FreeGrant = {
  grantId: "g1",
  orgId: "o1",
  workspaceName: "Nursing <b>School</b>",
  founderProfileId: "p1",
  founderEmail: "pia@school.edu",
  kind: "program",
  teacherCap: 80,
  expiresAt: "2031-09-01T06:00:00Z",
  grantedBy: "program:owner:00000000-0000-4000-8000-000000000001",
  reason: "Signed",
  contractRef: "INV-1",
};

const BETA: FreeGrant = {
  grantId: "g2",
  orgId: "o2",
  workspaceName: "Ward 4",
  founderProfileId: "p2",
  founderEmail: "bea@school.edu",
  kind: "beta",
  teacherCap: null,
  expiresAt: null,
  grantedBy: "beta_pass:x",
  reason: null,
  contractRef: null,
};

const SHARED: FreeGrant = {
  ...BETA,
  grantId: "g3",
  orgId: "o3",
  workspaceName: "LeaRN",
  founderProfileId: null,
  founderEmail: null,
  kind: "exempt",
  grantedBy: "migration",
  reason: "shared workspace",
};

describe("FreeAccessList", () => {
  it("lists each grant in the order given, with its end, kind, founder, giver and reason", () => {
    render(<FreeAccessList grants={[PROGRAM, BETA, SHARED]} />);
    const rows = within(screen.getByRole("list", { name: "Free access" })).getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    const [program, beta, shared] = rows as [HTMLElement, HTMLElement, HTMLElement];

    expect(program).toHaveTextContent("Nursing <b>School</b>");
    expect(program.querySelector("b")).toBeNull();
    expect(program).toHaveTextContent("Through 31 August 2031");
    expect(program).toHaveTextContent("AccessProgram, up to 80 teachers");
    expect(program).toHaveTextContent("Started bypia@school.edu");
    expect(program).toHaveTextContent("Given byAn owner, on People");
    expect(program).toHaveTextContent("WhySigned");
    expect(program).toHaveTextContent("ContractINV-1");

    expect(beta).toHaveTextContent("No end date");
    expect(beta).toHaveTextContent("AccessBeta access");
    expect(beta).toHaveTextContent("Given byA beta pass link");
    expect(beta).not.toHaveTextContent("Why");

    expect(shared).toHaveTextContent("Started byNobody");
    expect(shared).toHaveTextContent("Given byWhen billing started");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("offers Extend for a Program and Revoke for each, with the action", () => {
    render(
      <FreeAccessList
        grants={[PROGRAM, BETA]}
        action={vi.fn(async () => ({ status: "idle" as const }))}
      />,
    );
    expect(
      within(screen.getByRole("group", { name: "Free access for Nursing <b>School</b>" }))
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Extend", "Revoke"]);
    expect(
      within(screen.getByRole("group", { name: "Free access for Ward 4" }))
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Revoke"]);
  });

  it("says so when no workspace has free access", () => {
    render(<FreeAccessList grants={[]} />);
    expect(screen.getByRole("status")).toHaveTextContent("No workspace has free access.");
  });
});
