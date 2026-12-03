import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/account/deviceActions", () => ({
  signOutDevice: vi.fn(),
  signOutOtherDevices: vi.fn(),
}));

import type { SignedInViewer } from "@/lib/classes/viewer";
import { SignInSecuritySection } from "./SignInSecuritySection";

const CURRENT = "00000000-0000-4000-8000-0000000000a1";
const OTHER = "00000000-0000-4000-8000-0000000000a2";

function viewerWith(rows: unknown[] | null) {
  const rpc = vi.fn(async () => ({ data: rows, error: rows ? null : { code: "x" } }));
  const getClaims = vi.fn(async () => ({ data: { claims: { session_id: CURRENT } } }));
  const viewer = {
    status: "signed_in",
    userId: "u",
    email: "nurse@school.edu",
    role: "student",
    displayName: null,
    supabase: { rpc, auth: { getClaims } },
  } as unknown as SignedInViewer;
  return { viewer, rpc };
}

const rows = [
  {
    id: CURRENT,
    created_at: "2026-12-01T00:00:00Z",
    refreshed_at: "2026-12-03T00:00:00Z",
    user_agent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) Version/18.1 Safari/604.1",
  },
  {
    id: OTHER,
    created_at: "2026-11-01T00:00:00Z",
    refreshed_at: "2026-11-02T00:00:00Z",
    user_agent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36",
  },
];

describe("SignInSecuritySection", () => {
  it("holds Password, then Signed-in devices read from the caller's own sessions", async () => {
    const { viewer, rpc } = viewerWith(rows);
    render(await SignInSecuritySection({ viewer, demo: false }));
    const headings = screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
    expect(headings).toEqual(["Password", "Signed-in devices"]);
    expect(rpc).toHaveBeenCalledWith("list_my_sessions");
    expect(screen.getByText("Safari on iPhone")).toBeInTheDocument();
    expect(screen.getByText("This device")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign out Chrome on Windows" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign out everywhere else" })).toBeInTheDocument();
  });

  it("shows the shared demo account a line and no list, and reads no sessions", async () => {
    const { viewer, rpc } = viewerWith(rows);
    render(await SignInSecuritySection({ viewer, demo: true }));
    expect(rpc).not.toHaveBeenCalled();
    expect(
      screen.getByText("The demo account is shared, so its devices are not listed here."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("link", { name: "Change your password" })).toBeNull();
  });

  it("keeps the password link when the devices cannot be read", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const { viewer } = viewerWith(null);
    render(await SignInSecuritySection({ viewer, demo: false }));
    expect(screen.getByRole("link", { name: "Change your password" })).toBeInTheDocument();
    expect(screen.getByText(/could not be loaded just now/)).toBeInTheDocument();
    logged.mockRestore();
  });
});
