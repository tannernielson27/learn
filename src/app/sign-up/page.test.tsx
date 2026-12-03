import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/classes/viewer", () => ({ readViewer: async () => ({ status: "signed_out" }) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));
vi.mock("./actions", () => ({ createAccount: vi.fn(async () => ({ status: "idle" })) }));
vi.mock("@/app/auth/google/actions", () => ({ continueWithGoogle: vi.fn(async () => {}) }));

import SignUpPage from "./page";

const TRIAL = "Teachers get a 7-day free trial, then from $14.99 a month. Free for students.";

async function renderPage(searchParams: Record<string, string>) {
  const page = await SignUpPage({
    params: Promise.resolve({}),
    searchParams: Promise.resolve(searchParams),
  } satisfies PageProps<"/sign-up">);
  render(page);
}

describe("sign-up page (#563)", () => {
  it("is headed in the site's display type under the wordmark", async () => {
    await renderPage({});

    expect(within(screen.getByRole("main")).getByRole("link", { name: "LeaRN" })).toHaveAttribute(
      "href",
      "/",
    );
    expect(screen.getByRole("heading", { level: 1, name: "Create an account" })).toHaveClass(
      "display-section",
    );
  });

  it("names the free trial for someone arriving from Start your free trial", async () => {
    await renderPage({});

    expect(screen.getByText(TRIAL)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "See pricing" })).toHaveAttribute("href", "/pricing");
  });

  it("names the lowest monthly price from the public offer, and no semester pass (#667)", async () => {
    await renderPage({});

    const text = document.body.textContent ?? "";
    expect(text).toContain("from $14.99 a month");
    expect(text).not.toMatch(/semester/i);
    expect(text.match(/\$\d+(?:\.\d{2})?/g)).toEqual(["$14.99"]);
  });

  it("names it on a teacher's link too", async () => {
    await renderPage({ role: "teacher" });

    expect(screen.getByText(TRIAL)).toBeInTheDocument();
  });

  it("says nothing of a price on a student's link", async () => {
    await renderPage({ role: "student" });
    expect(screen.queryByText(TRIAL)).not.toBeInTheDocument();
  });

  it("says nothing of a price on a link that carries a class code", async () => {
    await renderPage({ code: "ABCD-EFGH" });
    expect(screen.queryByText(TRIAL)).not.toBeInTheDocument();
  });

  describe("Continue with Google (#710)", () => {
    afterEach(() => {
      vi.unstubAllEnvs();
    });

    function posted(name: string): string | undefined {
      const form = screen.getByRole("button", { name: "Continue with Google" }).closest("form");
      return form?.querySelector<HTMLInputElement>(`input[name="${name}"]`)?.value;
    }

    it("is not offered while the flag is off", async () => {
      vi.stubEnv("NEXT_PUBLIC_GOOGLE_SIGN_IN", "0");
      await renderPage({ role: "teacher" });
      expect(screen.queryByRole("button", { name: "Continue with Google" })).toBeNull();
    });

    it("carries the role, the class code and next through Google", async () => {
      vi.stubEnv("NEXT_PUBLIC_GOOGLE_SIGN_IN", "1");
      await renderPage({ code: "CLASS1", next: "/b/passToken" });
      expect(posted("role")).toBe("student");
      expect(posted("code")).toBe("CLASS1");
      expect(posted("next")).toBe("/b/passToken");
    });

    it("never carries an unsafe next", async () => {
      vi.stubEnv("NEXT_PUBLIC_GOOGLE_SIGN_IN", "1");
      await renderPage({ role: "teacher", next: "https://evil.example" });
      expect(posted("next")).toBe("/author");
    });
  });
});
