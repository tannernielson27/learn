import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GoogleSignIn } from "./GoogleSignIn";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("GoogleSignIn (#710)", () => {
  it("draws nothing while the flag is off", () => {
    vi.stubEnv("NEXT_PUBLIC_GOOGLE_SIGN_IN", "");
    const { container } = render(<GoogleSignIn action={vi.fn()} next="/learn" />);
    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByRole("button", { name: "Continue with Google" })).toBeNull();
  });

  it("draws nothing for any value but 1", () => {
    vi.stubEnv("NEXT_PUBLIC_GOOGLE_SIGN_IN", "true");
    const { container } = render(<GoogleSignIn action={vi.fn()} next="/learn" />);
    expect(container).toBeEmptyDOMElement();
  });

  it("offers Continue with Google, with Google's mark hidden from assistive tech", () => {
    vi.stubEnv("NEXT_PUBLIC_GOOGLE_SIGN_IN", "1");
    render(<GoogleSignIn action={vi.fn()} next="/learn" />);
    const button = screen.getByRole("button", { name: "Continue with Google" });
    expect(button.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByText("or")).toBeInTheDocument();
  });

  it("posts what the person was doing", async () => {
    vi.stubEnv("NEXT_PUBLIC_GOOGLE_SIGN_IN", "1");
    const action = vi.fn<(data: FormData) => Promise<void>>(async () => {});
    render(<GoogleSignIn action={action} next="/c/token123" role="student" code="CLASS1" />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Continue with Google" }));
    const posted = action.mock.calls[0]?.[0];
    expect(posted?.get("next")).toBe("/c/token123");
    expect(posted?.get("role")).toBe("student");
    expect(posted?.get("code")).toBe("CLASS1");
  });
});
