import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { PersonActionState, PersonSummary } from "@/lib/owner/personActionState";
import { PersonActions } from "./PersonActions";

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute("open");
  };
});

const ADA: PersonSummary = {
  profileId: "00000000-0000-4000-8000-0000000006b1",
  name: "Ada <b>Lovelace</b>",
  email: "ada@school.edu",
  role: "instructor",
  inSharedWorkspace: true,
  mayBeSuppressed: true,
};

function setup(
  person: PersonSummary = ADA,
  answer: PersonActionState = {
    status: "done",
    action: "make_admin",
    message: "Ada Lovelace is now an admin.",
  },
) {
  const posted: Record<string, string>[] = [];
  const action = vi.fn(async (_state: PersonActionState, data: FormData) => {
    posted.push(Object.fromEntries(data.entries()) as Record<string, string>);
    return answer;
  });
  const historyAction = vi.fn(async () => ({ status: "loaded" as const, entries: [] }));
  render(<PersonActions person={person} action={action} historyAction={historyAction} />);
  return { action, historyAction, posted };
}

async function openActions() {
  await userEvent.click(screen.getByRole("button", { name: "Actions for Ada <b>Lovelace</b>" }));
  return screen.getByRole("group", { name: "Actions for Ada <b>Lovelace</b>" });
}

describe("PersonActions", () => {
  it("shows nothing but Actions and History until opened", () => {
    setup();
    expect(screen.getByRole("button", { name: /Actions for/ })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(screen.queryByRole("button", { name: "Make admin" })).not.toBeInTheDocument();
  });

  it("lists the row's actions, names drawn as text", async () => {
    setup();
    const group = await openActions();
    expect(
      within(group)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual([
      "Resend invite",
      "Send sign-in link",
      "Send password reset",
      "Make admin",
      "Remove from the shared workspace",
      "Clear do-not-send",
    ]);
    expect(document.querySelector("b")).toBeNull();
  });

  it("does nothing on the first press: the confirm step says what happens", async () => {
    const { action } = setup();
    const group = await openActions();
    await userEvent.click(
      within(group).getByRole("button", { name: "Remove from the shared workspace" }),
    );
    const dialog = screen.getByRole("dialog", {
      name: "Remove Ada <b>Lovelace</b> from the shared workspace?",
    });
    expect(dialog).toHaveTextContent("signed out everywhere");
    expect(action).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(action).not.toHaveBeenCalled();
  });

  it("acts on confirm, posting the action and the id, and shows the answer as a sentence", async () => {
    const { posted } = setup();
    const group = await openActions();
    await userEvent.click(within(group).getByRole("button", { name: "Make admin" }));
    await userEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Make admin" }),
    );
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("Ada Lovelace is now an admin."),
    );
    expect(posted).toEqual([{ action: "make_admin", profile_id: ADA.profileId }]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("posts the destination the invitation's wording follows", async () => {
    const { posted } = setup({ ...ADA, inSharedWorkspace: false });
    const group = await openActions();
    await userEvent.click(within(group).getByRole("button", { name: "Resend invite" }));
    await userEvent.click(screen.getByRole("button", { name: "Send the invitation" }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toEqual({
      action: "resend_invite",
      profile_id: ADA.profileId,
      destination: "own_workspace_free",
    });
  });

  it("shows a refusal as an alert", async () => {
    setup(ADA, {
      status: "error",
      action: "make_admin",
      message: "Nothing was done. Try again in a minute.",
    });
    const group = await openActions();
    await userEvent.click(within(group).getByRole("button", { name: "Send sign-in link" }));
    await userEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Send sign-in link" }),
    );
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Nothing was done. Try again in a minute.",
      ),
    );
  });

  it("opens the History, which loads for this person", async () => {
    const { historyAction } = setup();
    await act(async () => {
      await userEvent.click(
        screen.getByRole("button", { name: "History for Ada <b>Lovelace</b>" }),
      );
    });
    expect(historyAction).toHaveBeenCalledWith(ADA.profileId);
    expect(await screen.findByText(/Nothing has happened/)).toBeInTheDocument();
  });

  it("offers a student only the emails", async () => {
    setup({ ...ADA, role: "student", inSharedWorkspace: false, mayBeSuppressed: false });
    const group = await openActions();
    expect(within(group).getAllByRole("button")).toHaveLength(2);
  });
});
