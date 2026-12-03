import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { EMPTY_PROFILE, type ProfileFormState } from "@/lib/account/profileOptions";
import { ProfileForm, type ProfileFormProps } from "./ProfileForm";

const ZONES = ["America/Denver", "Europe/London", "UTC"];

function setup(result: ProfileFormState, props: Partial<ProfileFormProps> = {}) {
  const action = vi.fn<ProfileFormProps["action"]>(async () => result);
  render(
    <ProfileForm
      action={action}
      teacher
      profile={{ ...EMPTY_PROFILE, timeZone: "America/Denver" }}
      zones={ZONES}
      {...props}
    />,
  );
  return { action, user: userEvent.setup() };
}

describe("ProfileForm", () => {
  it("saves a teacher's fields and says the profile is saved", async () => {
    const { action, user } = setup({ status: "saved" });
    await user.type(screen.getByRole("textbox", { name: "School" }), "Westfield");
    await user.click(screen.getByRole("button", { name: "Save profile" }));
    expect(action.mock.calls[0]![1].get("schoolName")).toBe("Westfield");
    expect(await screen.findByRole("status")).toHaveTextContent("Profile saved.");
    // Controlled: React's reset after the action does not wipe what was saved.
    expect(screen.getByRole("textbox", { name: "School" })).toHaveValue("Westfield");
  });

  it("is a time zone form for a student", async () => {
    const { user } = setup({ status: "saved" }, { teacher: false });
    expect(screen.queryByRole("textbox", { name: "School" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Save time zone" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Time zone saved.");
  });

  it("shows a refusal that names no field as an alert", async () => {
    const { user } = setup({
      status: "error",
      field: null,
      error: "Your profile could not be saved just now. Try again.",
    });
    await user.click(screen.getByRole("button", { name: "Save profile" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("could not be saved");
    expect(screen.getByRole("status")).toHaveTextContent("");
  });

  it("puts a field's error under that field", async () => {
    const { user } = setup({ status: "error", field: "schoolName", error: "Too long." });
    await user.click(screen.getByRole("button", { name: "Save profile" }));
    expect(await screen.findByText("Too long.")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "School" })).toHaveFocus();
  });
});
