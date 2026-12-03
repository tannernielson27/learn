import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { DeleteAccountState } from "@/lib/account/deleteRequest";
import { DeleteAccountForm } from "./DeleteAccountForm";

describe("DeleteAccountForm", () => {
  it("sends the typed address and shows a refusal, focusing the field", async () => {
    const action = vi.fn(
      async (_state: DeleteAccountState, form: FormData): Promise<DeleteAccountState> => {
        expect(form.get("confirmEmail")).toBe("sam@example.test");
        return { status: "error", error: "Type the email address you sign in with." };
      },
    );
    render(<DeleteAccountForm action={action} email="sam@example.test" />);
    expect(screen.getByText("You sign in with sam@example.test.")).toBeVisible();
    const field = screen.getByLabelText("Type your email address to confirm");
    await userEvent.type(field, "sam@example.test");
    await userEvent.click(screen.getByRole("button", { name: "Delete my account in 14 days" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Type the email address/);
    expect(action).toHaveBeenCalledTimes(1);
    expect(field).toHaveFocus();
  });
});
