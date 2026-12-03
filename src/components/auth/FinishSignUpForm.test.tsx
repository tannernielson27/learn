import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { FinishSignUpForm, type FinishSignUpFormProps } from "./FinishSignUpForm";

function setup(over: Partial<FinishSignUpFormProps> = {}) {
  const action = vi.fn<FinishSignUpFormProps["action"]>(async () => ({ status: "idle" }));
  render(
    <FinishSignUpForm
      action={action}
      defaultName="Pat Lee"
      initialRole={null}
      classCode={null}
      next={null}
      askRole
      {...over}
    />,
  );
  return { action, user: userEvent.setup() };
}

describe("FinishSignUpForm (#710)", () => {
  it("asks the role, starts the name from Google, and carries the Terms line", () => {
    setup();
    expect(screen.getByRole("radio", { name: "I teach" })).not.toBeChecked();
    expect(screen.getByRole("textbox", { name: "Your name" })).toHaveValue("Pat Lee");
    expect(screen.getByRole("link", { name: "Terms of Service" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create account" })).toBeEnabled();
  });

  it("asks no role for an invitation, and posts where to go back to", async () => {
    const { action, user } = setup({ askRole: false, next: "/w/inviteToken" });
    expect(screen.queryByRole("radio")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Create account" }));
    expect(action.mock.calls[0]?.[1].get("next")).toBe("/w/inviteToken");
  });

  it("posts the role and the class code", async () => {
    const { action, user } = setup({ initialRole: "student", classCode: "CLASS1" });
    await user.click(screen.getByRole("button", { name: "Create account" }));
    const posted = action.mock.calls[0]?.[1];
    expect(posted?.get("role")).toBe("student");
    expect(posted?.get("code")).toBe("CLASS1");
  });

  it("puts a refusal next to the field it is about", async () => {
    const action = vi.fn<FinishSignUpFormProps["action"]>(async () => ({
      status: "error",
      error: "Enter your name.",
      field: "displayName",
    }));
    const { user } = setup({ action, initialRole: "teacher" });
    await user.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByText("Enter your name.")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Your name" })).toHaveFocus();
  });
});
