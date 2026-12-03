import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const redirect = vi.hoisted(() =>
  vi.fn((path: string): never => {
    throw new Error(`redirect:${path}`);
  }),
);
vi.mock("next/navigation", () => ({ redirect }));
vi.mock("./actions", () => ({
  requestDeletionAction: vi.fn(),
  cancelDeletionAction: vi.fn(),
}));
vi.mock("@/app/author/actions", () => ({ signOut: vi.fn() }));

const rpc = vi.hoisted(() => vi.fn());
const viewer = vi.hoisted(() => ({ current: { status: "signed_out" } as Record<string, unknown> }));
vi.mock("@/lib/classes/viewer", () => ({ readViewer: async () => viewer.current }));
const pending = vi.hoisted(() => ({ current: null as Date | null }));
vi.mock("@/lib/auth/verifiedProfile", () => ({
  readVerifiedProfile: async () => ({ deletionPendingAfter: pending.current }),
}));
const demo = vi.hoisted(() => ({ current: null as { email: string; password: string } | null }));
vi.mock("@/lib/auth/demoAccount", () => ({ readDemoAccount: () => demo.current }));

import DeleteAccountPage from "./page";

async function renderPage(search: Record<string, string> = {}) {
  render(await DeleteAccountPage({ searchParams: Promise.resolve(search) } as never));
}

beforeEach(() => {
  vi.clearAllMocks();
  pending.current = null;
  demo.current = null;
  viewer.current = {
    status: "signed_in",
    userId: "00000000-0000-4000-8000-0000000000a1",
    email: "sam@example.test",
    role: "student",
    displayName: null,
    supabase: { rpc },
  };
});

describe("the delete account page", () => {
  it("sends a visitor to sign in, and back here", async () => {
    viewer.current = { status: "signed_out" };
    await expect(DeleteAccountPage({ searchParams: Promise.resolve({}) } as never)).rejects.toThrow(
      "redirect:/sign-in?next=%2Faccount%2Fdelete",
    );
  });

  it("shows what happens and the form", async () => {
    rpc.mockResolvedValueOnce({ data: [{ role: "student", class_count: 1 }], error: null });
    await renderPage();
    expect(screen.getByRole("heading", { level: 1, name: "Delete your account" })).toBeVisible();
    expect(screen.getByText(/leave your 1 class/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Delete my account in 14 days" })).toBeVisible();
  });

  it("offers no form when the preview cannot be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    rpc.mockResolvedValueOnce({ data: null, error: { code: "08006" } });
    await renderPage();
    expect(screen.getByText(/could not be checked just now/)).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("refuses the demo account", async () => {
    demo.current = { email: "sam@example.test", password: "x".repeat(12) };
    rpc.mockResolvedValueOnce({ data: [{ role: "instructor" }], error: null });
    await renderPage();
    expect(screen.getByText(/demo account is shared/)).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows a pending account its date and Cancel deletion", async () => {
    pending.current = new Date("2026-12-17T15:30:00Z");
    await renderPage({ cancel: "failed" });
    expect(
      screen.getByText("This account is set to be deleted on 17 December 2026."),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Cancel deletion" })).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent(/could not be cancelled/);
    expect(rpc).not.toHaveBeenCalled();
  });
});
