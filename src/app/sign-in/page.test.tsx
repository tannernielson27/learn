import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./actions", () => ({
  requestSignInLink: vi.fn(async () => ({ status: "idle" })),
  requestPasswordReset: vi.fn(async () => ({ status: "idle" })),
  signInAsDemo: vi.fn(async () => ({ status: "idle" })),
  signInWithEmailPassword: vi.fn(async () => ({ status: "idle" })),
  verifySignInCode: vi.fn(async () => ({ status: "idle" })),
}));
vi.mock("@/lib/auth/demoAccount", () => ({ readDemoAccount: () => null }));
vi.mock("@/app/auth/google/actions", () => ({ continueWithGoogle: vi.fn(async () => {}) }));

import SignInPage from "./page";

async function renderPage(searchParams: Record<string, string>) {
  const page = await SignInPage({
    params: Promise.resolve({}),
    searchParams: Promise.resolve(searchParams),
  } satisfies PageProps<"/sign-in">);
  render(page);
}

describe("sign-in page", () => {
  it("is headed Sign in, and leaves focus alone, on an ordinary visit", async () => {
    await renderPage({});

    const heading = screen.getByRole("heading", { level: 1, name: "Sign in" });
    expect(heading).not.toHaveFocus();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("after a failed link, says so under a focused heading with the form ready (#267)", async () => {
    await renderPage({ error: "link" });

    expect(screen.getByRole("heading", { level: 1, name: "Get a new sign-in link" })).toHaveFocus();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "That sign-in link has expired or was already used.",
    );
    expect(screen.getByRole("textbox", { name: "Email address" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Email me a sign-in link" })).toBeEnabled();
  });

  it("ignores any other error value", async () => {
    await renderPage({ error: "<script>" });

    expect(screen.getByRole("heading", { level: 1, name: "Sign in" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("wears the public site's look: the wordmark home and a display heading (#563)", async () => {
    await renderPage({});

    expect(within(screen.getByRole("main")).getByRole("link", { name: "LeaRN" })).toHaveAttribute(
      "href",
      "/",
    );
    expect(screen.getByRole("heading", { level: 1, name: "Sign in" })).toHaveClass(
      "display-section",
    );
  });

  describe("Continue with Google (#710)", () => {
    afterEach(() => {
      vi.unstubAllEnvs();
    });

    it("is not offered while the flag is off", async () => {
      vi.stubEnv("NEXT_PUBLIC_GOOGLE_SIGN_IN", "");
      await renderPage({});
      expect(screen.queryByRole("button", { name: "Continue with Google" })).toBeNull();
    });

    it("is offered above the email form when the flag is on, carrying next", async () => {
      vi.stubEnv("NEXT_PUBLIC_GOOGLE_SIGN_IN", "1");
      await renderPage({ next: "/c/token123" });
      const button = screen.getByRole("button", { name: "Continue with Google" });
      const form = button.closest("form");
      expect(form?.querySelector<HTMLInputElement>('input[name="next"]')?.value).toBe(
        "/c/token123",
      );
    });

    it("says a Google trip did not finish", async () => {
      await renderPage({ error: "google" });
      expect(screen.getByRole("alert")).toHaveTextContent("Signing in with Google did not finish");
    });

    it("says when no account uses that Google address", async () => {
      await renderPage({ error: "google-no-account" });
      expect(screen.getByRole("alert")).toHaveTextContent("No LeaRN account uses that Google");
    });
  });
});
