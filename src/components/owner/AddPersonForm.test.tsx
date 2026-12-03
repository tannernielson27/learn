import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { AddPersonState, ResendInviteState } from "@/lib/owner/addPersonState";
import { AddPersonForm, type AddPersonFormProps } from "./AddPersonForm";

const PROFILE = "00000000-0000-4000-8000-0000000006a1";

function setup(result: AddPersonState, resendResult: ResendInviteState = { status: "sent" }) {
  const action = vi.fn<AddPersonFormProps["action"]>(async () => result);
  const resendAction = vi.fn<AddPersonFormProps["resendAction"]>(async () => resendResult);
  render(<AddPersonForm action={action} resendAction={resendAction} />);
  return { action, resendAction, user: userEvent.setup() };
}

const emailField = () => screen.getByRole("textbox", { name: "Email address" });
const nameField = () => screen.getByRole("textbox", { name: "Name" });
const shared = () => screen.getByRole("radio", { name: "Teacher in the shared LeaRN workspace" });
const own = () =>
  screen.getByRole("radio", { name: "Teacher with their own workspace and free access" });
const reasonField = () => screen.queryByRole("textbox", { name: "Why they get free access" });

async function fill(user: ReturnType<typeof userEvent.setup>) {
  await user.type(emailField(), "ada@school.edu");
  await user.type(nameField(), "Ada Lovelace");
}

describe("AddPersonForm", () => {
  it("asks for an address, a name and where they go, the shared workspace first", () => {
    setup({ status: "idle" });
    expect(emailField()).toHaveAttribute("type", "email");
    expect(emailField()).toHaveAttribute("maxlength", "254");
    expect(nameField()).toHaveAttribute("maxlength", "80");
    expect(screen.getByRole("group", { name: "Where they go" })).toBeInTheDocument();
    expect(shared()).toBeChecked();
    expect(own()).not.toBeChecked();
    expect(reasonField()).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add person" })).toBeEnabled();
  });

  it("asks why only for their own workspace, and posts it", async () => {
    const { action, user } = setup({ status: "idle" });
    await fill(user);
    await user.click(own());
    expect(reasonField()).toBeInTheDocument();
    expect(reasonField()).toHaveAttribute("maxlength", "500");
    await user.type(reasonField()!, "Nursing school pilot");
    await user.click(screen.getByRole("button", { name: "Add person" }));
    const posted = action.mock.calls[0]![1];
    expect(posted.get("email")).toBe("ada@school.edu");
    expect(posted.get("name")).toBe("Ada Lovelace");
    expect(posted.get("destination")).toBe("own_workspace_free");
    expect(posted.get("reason")).toBe("Nursing school pilot");
  });

  it("says who was added and where, and empties the form", async () => {
    const { user } = setup({
      status: "added",
      profileId: PROFILE,
      email: "ada@school.edu",
      destination: "shared_workspace_teacher",
      emailSent: true,
    });
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Add person" }));
    const note = await screen.findByText(/The invitation is on its way/);
    expect(note).toHaveTextContent(
      "Added ada@school.edu as a teacher in the shared LeaRN workspace. The invitation is on its way.",
    );
    expect(emailField()).toHaveValue("");
    expect(nameField()).toHaveValue("");
    expect(screen.queryByRole("button", { name: "Send again" })).not.toBeInTheDocument();
  });

  it("ties a field's refusal to that field, keeps what was typed and focuses it", async () => {
    const { user } = setup({
      status: "error",
      field: "name",
      message: "Enter their name.",
    });
    await user.type(emailField(), "ada@school.edu");
    await user.click(screen.getByRole("button", { name: "Add person" }));
    expect(await screen.findByText("Enter their name.")).toBeInTheDocument();
    expect(nameField()).toHaveAccessibleDescription("Enter their name.");
    expect(nameField()).toBeInvalid();
    expect(nameField()).toHaveFocus();
    expect(emailField()).toHaveValue("ada@school.edu");
  });

  it("puts a refusal that is no one field's at the foot of the form", async () => {
    const { user } = setup({
      status: "error",
      message: "That address belongs to a student, and a student is not made a teacher here.",
    });
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Add person" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/belongs to a student/);
    expect(emailField()).toHaveValue("ada@school.edu");
  });

  it("says when the email did not send and offers Send again, which posts the person", async () => {
    const { resendAction, user } = setup(
      {
        status: "added",
        profileId: PROFILE,
        email: "ada@school.edu",
        destination: "own_workspace_free",
        emailSent: false,
      },
      { status: "sent" },
    );
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Add person" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Added, but the email did not send");
    expect(alert).toHaveTextContent(
      "ada@school.edu is a teacher with their own workspace and free access, but has not been told.",
    );
    expect(alert).toHaveFocus();

    await user.click(within(alert).getByRole("button", { name: "Send again" }));
    const posted = resendAction.mock.calls[0]![1];
    expect(posted.get("profile_id")).toBe(PROFILE);
    expect(posted.get("destination")).toBe("own_workspace_free");
    expect(await screen.findByText(/The invitation is on its way/)).toBeInTheDocument();
  });

  it("keeps Send again when it fails, with why", async () => {
    const { user } = setup(
      {
        status: "added",
        profileId: PROFILE,
        email: "ada@school.edu",
        destination: "shared_workspace_teacher",
        emailSent: false,
      },
      { status: "error", message: "The email did not send. Try again." },
    );
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Add person" }));
    await user.click(await screen.findByRole("button", { name: "Send again" }));
    expect(await screen.findByText("The email did not send. Try again.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send again" })).toBeInTheDocument();
  });
});
