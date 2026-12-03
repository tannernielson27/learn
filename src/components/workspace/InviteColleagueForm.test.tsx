import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  InviteColleagueForm,
  type InviteColleagueFormProps,
  type InviteColleagueState,
} from "./InviteColleagueForm";

function setup(result: InviteColleagueState) {
  const action = vi.fn<InviteColleagueFormProps["action"]>(async () => result);
  const view = render(<InviteColleagueForm action={action} />);
  return { action, user: userEvent.setup(), ...view };
}

const field = () => screen.getByRole("textbox", { name: "Colleague's email address" });

async function submit(user: ReturnType<typeof userEvent.setup>, email: string) {
  await user.type(field(), email);
  await user.click(screen.getByRole("button", { name: "Send invitation" }));
}

describe("InviteColleagueForm", () => {
  it("asks for one email address, with no hint under it", () => {
    setup({ status: "idle" });
    expect(field()).toHaveAttribute("type", "email");
    expect(field()).toHaveAttribute("name", "email");
    expect(field()).toBeRequired();
    expect(field()).toHaveAttribute("maxlength", "254");
    expect(field()).not.toHaveAttribute("aria-describedby");
    expect(screen.getAllByRole("textbox")).toHaveLength(1);
  });

  it("sends the address to the action, says where the invitation went and empties the field", async () => {
    const { action, user } = setup({ status: "sent", email: "kim@school.edu" });
    await submit(user, "kim@school.edu");
    expect(action.mock.calls[0]![1].get("email")).toBe("kim@school.edu");
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Invitation sent to kim@school.edu.",
    );
    expect(field()).toHaveValue("");
    expect(field()).toHaveFocus();
  });

  it("ties a refusal to the field and keeps what was typed", async () => {
    const { user } = setup({
      status: "error",
      error: "That address already belongs to a member of this workspace.",
    });
    await submit(user, "kim@school.edu");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "That address already belongs to a member of this workspace.",
    );
    expect(field()).toHaveAccessibleDescription(
      "That address already belongs to a member of this workspace.",
    );
    expect(field()).toBeInvalid();
    expect(field()).toHaveValue("kim@school.edu");
    expect(field()).toHaveFocus();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("draws an address that looks like markup as text", async () => {
    const hostile = '<img src=x onerror="alert(1)">@school.edu';
    const { user, container } = setup({ status: "sent", email: hostile });
    await submit(user, "kim@school.edu");
    expect(await screen.findByRole("status")).toHaveTextContent(hostile);
    expect(container.querySelector("img")).toBeNull();
  });
});

describe("InviteColleagueForm: the plan's limit (#662)", () => {
  const draw = (limit: InviteColleagueFormProps["limit"]) =>
    render(<InviteColleagueForm action={vi.fn()} limit={limit} />);

  it("draws the form when the plan has room", () => {
    draw({ kind: "open" });
    expect(field()).toBeInTheDocument();
  });

  it("Individual, for the person who started it: a way to Billing instead of the form", () => {
    draw({ kind: "individual", upgrade: true, canManage: true });
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button", { name: "Send invitation" })).toBeNull();
    expect(screen.getByText("The Individual plan holds 1 teacher.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Upgrade to Team to add teachers" })).toHaveAttribute(
      "href",
      "#billing-heading",
    );
  });

  it("Individual with no switch here (a semester pass, a subscription set to end): contact us", () => {
    draw({ kind: "individual", upgrade: false, canManage: true });
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("link", { name: /Upgrade/ })).toBeNull();
    expect(screen.getByRole("link", { name: "Contact us" })).toHaveAttribute(
      "href",
      "mailto:support@learnursing.app",
    );
  });

  it("Individual, for a colleague: who to ask", () => {
    draw({ kind: "individual", upgrade: false, canManage: false });
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(
      screen.getByText("Ask the person who started this workspace to switch to the Team plan."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("Team at its cap: says so, and points to a Program", () => {
    draw({ kind: "team_full", cap: 5 });
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByText("Team holds 5 teachers.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Contact us about Program" })).toHaveAttribute(
      "href",
      "mailto:support@learnursing.app",
    );
  });
});
