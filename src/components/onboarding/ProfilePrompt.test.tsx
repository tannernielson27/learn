import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { EMPTY_PROFILE, type ProfileFormState } from "@/lib/account/profileOptions";
import { ProfilePrompt, type ProfilePromptProps } from "./ProfilePrompt";

const ZONES = ["America/Denver", "Europe/London", "UTC"];

function setup(result: ProfileFormState) {
  const action = vi.fn<ProfilePromptProps["action"]>(async () => result);
  render(<ProfilePrompt action={action} profile={EMPTY_PROFILE} zones={ZONES} />);
  return { action, user: userEvent.setup() };
}

describe("ProfilePrompt", () => {
  it("asks once, with every field optional and a clear Skip", () => {
    setup({ status: "idle" });
    expect(screen.getByRole("heading", { level: 2, name: "About your teaching" })).toBeVisible();
    expect(screen.getByText(/All optional/)).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "School" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Time zone" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Skip" })).toBeInTheDocument();
  });

  it("Save posts the fields with intent save, then says where to change them", async () => {
    const { action, user } = setup({ status: "saved" });
    await user.type(screen.getByRole("textbox", { name: "School" }), "Westfield");
    await user.click(screen.getByRole("button", { name: "Save" }));
    const data = action.mock.calls[0]![1];
    expect(data.get("intent")).toBe("save");
    expect(data.get("schoolName")).toBe("Westfield");
    const done = await screen.findByText(/Saved\./);
    expect(done).toHaveFocus();
    expect(screen.getByRole("link", { name: "your account" })).toHaveAttribute(
      "href",
      "/account#profile",
    );
    expect(screen.queryByRole("textbox", { name: "School" })).toBeNull();
  });

  it("Skip posts intent skip and closes the question", async () => {
    const { action, user } = setup({ status: "skipped" });
    await user.click(screen.getByRole("button", { name: "Skip" }));
    expect(action.mock.calls[0]![1].get("intent")).toBe("skip");
    expect(await screen.findByText(/Skipped\./)).toHaveFocus();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });

  it("keeps the question open with the reason when the save is refused", async () => {
    const { user } = setup({ status: "error", field: null, error: "Could not save. Try again." });
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not save. Try again.");
    expect(screen.getByRole("button", { name: "Skip" })).toBeInTheDocument();
  });
});
