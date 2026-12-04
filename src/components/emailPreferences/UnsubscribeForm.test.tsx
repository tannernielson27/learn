import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { UnsubscribeForm, type UnsubscribeFormState } from "./UnsubscribeForm";

function setup(result: UnsubscribeFormState) {
  const action = vi.fn(async () => result);
  render(
    <UnsubscribeForm
      action={action}
      label="Assignment reminders"
      description="When an assignment opens."
      alwaysSent="Payment, security and sign-in emails always send."
      accountHref="/account#email-preferences"
    />,
  );
  return { action, user: userEvent.setup() };
}

describe("UnsubscribeForm (#707)", () => {
  it("asks first, and says which emails always send", () => {
    const { action } = setup({ status: "done" });
    expect(
      screen.getByRole("heading", { level: 1, name: "Turn off assignment reminders?" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Payment, security and sign-in emails always send.")).toBeVisible();
    expect(action).not.toHaveBeenCalled();
  });

  it("turns it off on the press, then says so and links back to the account", async () => {
    const { action, user } = setup({ status: "done" });
    await user.click(screen.getByRole("button", { name: "Turn off assignment reminders" }));
    expect(action).toHaveBeenCalledTimes(1);
    expect(
      await screen.findByRole("heading", { level: 1, name: "Assignment reminders are off." }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Turn them back on in your account" })).toHaveAttribute(
      "href",
      "/account#email-preferences",
    );
  });

  it.each([
    ["invalid", "This unsubscribe link does not work any more."],
    ["rate_limited", "Too many tries."],
    ["unavailable", "That did not work just now."],
  ] as const)("says why when the answer is %s", async (status, text) => {
    const { user } = setup({ status });
    await user.click(screen.getByRole("button", { name: "Turn off assignment reminders" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(text);
  });
});
