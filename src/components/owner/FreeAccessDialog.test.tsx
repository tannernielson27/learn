import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { FreeAccessActionKind, FreeAccessState } from "@/lib/owner/freeAccessState";
import { FreeAccessControls } from "./FreeAccessControls";

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute("open");
  };
});

const PROFILE = "00000000-0000-4000-8000-0000000006b1";
const GRANT = "00000000-0000-4000-8000-0000000006c1";

function setup(
  actions: FreeAccessActionKind[] = ["give_access", "give_program"],
  answer: FreeAccessState = {
    status: "done",
    action: "give_access",
    message: "Ward 4 has beta access with no end date. An email is on its way to bea@school.edu.",
  },
) {
  const posted: Record<string, string>[] = [];
  const action = vi.fn(async (_state: FreeAccessState, data: FormData) => {
    posted.push(Object.fromEntries(data.entries()) as Record<string, string>);
    return answer;
  });
  render(
    <FreeAccessControls
      actions={actions}
      workspaceName="Ward <i>4</i>"
      name="Bea"
      profileId={PROFILE}
      grantId={GRANT}
      action={action}
    />,
  );
  return { action, posted };
}

function dialog() {
  return screen.getByRole("dialog");
}

describe("the access dialog", () => {
  it("shows the row's buttons and no dialog until one is pressed", () => {
    setup();
    expect(
      within(screen.getByRole("group", { name: "Free access for Ward <i>4</i>" }))
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Give free access", "Give a Program"]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("gives free access: kind, optional last day and reason, posted with the founder's id", async () => {
    const { action, posted } = setup();
    await userEvent.click(screen.getByRole("button", { name: "Give free access" }));
    const open = dialog();
    expect(within(open).getByText("Give Ward <i>4</i> free access?")).toBeVisible();
    expect(open.querySelector("i")).toBeNull();
    expect(within(open).getByRole("radio", { name: "Beta access" })).toBeChecked();
    expect(within(open).queryByRole("radio", { name: /exempt/i })).not.toBeInTheDocument();

    await userEvent.click(within(open).getByRole("radio", { name: "Free access (grandfathered)" }));
    await userEvent.type(within(open).getByLabelText("Last day (optional)"), "2031-03-31");
    await userEvent.type(within(open).getByLabelText("Why they get it"), "Early teacher");
    await userEvent.click(within(open).getByRole("button", { name: "Give free access" }));

    await waitFor(() => expect(action).toHaveBeenCalledOnce());
    expect(posted[0]).toEqual({
      action: "give_access",
      profile_id: PROFILE,
      kind: "grandfathered",
      ends_on: "2031-03-31",
      reason: "Early teacher",
    });
    expect(await screen.findByRole("status")).toHaveTextContent("Ward 4 has beta access");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("does nothing on Cancel", async () => {
    const { action } = setup();
    await userEvent.click(screen.getByRole("button", { name: "Give free access" }));
    await userEvent.click(within(dialog()).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(action).not.toHaveBeenCalled();
  });

  it("asks a trial for its band only, and a contract for its days and reference", async () => {
    const { posted } = setup(["give_program"], {
      status: "done",
      action: "give_program",
      message: "Ward 4 has a Program.",
    });
    await userEvent.click(screen.getByRole("button", { name: "Give a Program" }));
    const open = dialog();
    expect(within(open).getByRole("radio", { name: "Program trial, 30 days" })).toBeChecked();
    expect(within(open).queryByLabelText("Contract reference")).not.toBeInTheDocument();
    expect(within(open).queryByLabelText("Teachers")).not.toBeInTheDocument();

    await userEvent.selectOptions(within(open).getByLabelText("Band"), "XL");
    expect(within(open).getByLabelText("Teachers")).toBeVisible();
    await userEvent.click(within(open).getByRole("radio", { name: "Program, under a contract" }));
    await userEvent.type(within(open).getByLabelText("Teachers"), "120");
    await userEvent.type(within(open).getByLabelText("Last day"), "2031-08-31");
    await userEvent.type(within(open).getByLabelText("Contract reference"), "INV-1");
    await userEvent.click(within(open).getByRole("button", { name: "Give the Program" }));

    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({
      action: "give_program",
      profile_id: PROFILE,
      kind: "program",
      band: "XL",
      teacher_cap: "120",
      starts_on: "",
      ends_on: "2031-08-31",
      contract_ref: "INV-1",
    });
  });

  it("keeps the dialog open with the field marked when the answer marks one", async () => {
    setup(["extend_program"], {
      status: "error",
      action: "extend_program",
      message:
        "The dates were refused: the last day must be after the first, and not already past.",
      field: "ends_on",
    });
    await userEvent.click(screen.getByRole("button", { name: "Extend" }));
    const open = dialog();
    await userEvent.type(within(open).getByLabelText("New last day"), "2020-01-01");
    await userEvent.click(within(open).getByRole("button", { name: "Extend the Program" }));
    await waitFor(() =>
      expect(within(dialog()).getByLabelText("New last day")).toHaveAttribute(
        "aria-invalid",
        "true",
      ),
    );
    expect(within(dialog()).getByText(/The dates were refused/)).toBeVisible();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("revokes by grant id, emailing nobody unless Tell them is ticked", async () => {
    const { posted } = setup(["revoke"], {
      status: "error",
      action: "revoke",
      message: "The shared workspace's free access is never revoked here.",
    });
    await userEvent.click(screen.getByRole("button", { name: "Revoke" }));
    const open = dialog();
    const tell = within(open).getByRole("checkbox", { name: /Tell them/ });
    expect(tell).not.toBeChecked();
    await userEvent.click(within(open).getByRole("button", { name: "Revoke" }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toEqual({ action: "revoke", grant_id: GRANT, reason: "" });
    expect(await screen.findByRole("alert")).toHaveTextContent("never revoked here");

    await userEvent.click(screen.getByRole("button", { name: "Revoke" }));
    await userEvent.click(within(dialog()).getByRole("checkbox", { name: /Tell them/ }));
    await userEvent.click(within(dialog()).getByRole("button", { name: "Revoke" }));
    await waitFor(() => expect(posted).toHaveLength(2));
    expect(posted[1]).toMatchObject({ tell_them: "on" });
  });

  it("draws nothing without actions", () => {
    const { container } = render(
      <FreeAccessControls
        actions={[]}
        workspaceName="W"
        name="N"
        profileId=""
        grantId={null}
        action={vi.fn()}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
