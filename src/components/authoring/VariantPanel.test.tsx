import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { CONFIRM_KEY_BUTTON_ID } from "@/lib/authoring/variant";
import { VariantPanel, type ConfirmKeyState, type VariantPanelProps } from "./VariantPanel";

const FROM = { href: "/author/items/source", label: "A client after hip surgery" };

function setup(
  props: Partial<VariantPanelProps> = {},
  result: ConfirmKeyState = { status: "confirmed" },
) {
  const confirm = vi.fn<NonNullable<VariantPanelProps["confirm"]>>(async () => result);
  const view = render(<VariantPanel unconfirmed confirm={confirm} writtenFrom={FROM} {...props} />);
  return { confirm, view, user: userEvent.setup() };
}

describe("VariantPanel (#623)", () => {
  it("marks an unconfirmed variant, says where it was written from, and offers one confirm", () => {
    setup();
    expect(screen.getByText("Answer key not confirmed", { exact: true })).toBeVisible();
    expect(screen.getByText("Drafted with AI", { exact: true })).toBeVisible();
    expect(screen.getByRole("link", { name: FROM.label })).toHaveAttribute("href", FROM.href);
    const confirm = screen.getByRole("button", { name: "Confirm answer key" });
    expect(confirm).toHaveAttribute("id", CONFIRM_KEY_BUTTON_ID);
    expect(screen.queryByText("Very close to the original")).not.toBeInTheDocument();
  });

  it("confirms only when the button is pressed, by keyboard, and says so in place of it", async () => {
    const { confirm, user, view } = setup();
    expect(confirm).not.toHaveBeenCalled();
    await user.tab();
    await user.tab();
    expect(screen.getByRole("button", { name: "Confirm answer key" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(confirm).toHaveBeenCalledTimes(1);
    // The page comes back with the key confirmed; the words take the button's place and focus.
    view.rerender(<VariantPanel unconfirmed={false} confirm={confirm} writtenFrom={FROM} />);
    const said = await screen.findByRole("status");
    expect(said).toHaveTextContent("Answer key confirmed.");
    expect(said).toHaveFocus();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByText("Answer key not confirmed")).not.toBeInTheDocument();
  });

  it("says why a confirm did not happen", async () => {
    const { user } = setup({}, { status: "error", error: "This question no longer exists." });
    await user.click(screen.getByRole("button", { name: "Confirm answer key" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("This question no longer exists.");
    expect(alert).toHaveFocus();
  });

  it("flags a variant very close to its original, as a warning", () => {
    setup({ veryClose: true });
    expect(screen.getByText("Very close to the original", { exact: true })).toBeVisible();
  });

  it("says a deleted source was deleted", () => {
    setup({ writtenFrom: null });
    expect(screen.getByText(/written from a question that has since been deleted/i)).toBeVisible();
  });

  it("lists the variants written from a question, and nothing for any other", () => {
    const { view } = setup({
      unconfirmed: false,
      writtenFrom: undefined,
      confirm: undefined,
      variants: [{ href: "/author/items/v1", label: "An older adult with pneumonia" }],
    });
    expect(screen.getByText("Variants written from this question")).toBeVisible();
    expect(screen.getByRole("link", { name: "An older adult with pneumonia" })).toBeVisible();
    expect(screen.queryByText("Answer key not confirmed")).not.toBeInTheDocument();
    view.rerender(<VariantPanel unconfirmed={false} />);
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
  });
});
