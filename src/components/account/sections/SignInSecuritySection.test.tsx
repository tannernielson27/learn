import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/app/auth/google/actions", () => ({
  connectGoogle: vi.fn(async () => ({ status: "idle" })),
  disconnectGoogle: vi.fn(async () => ({ status: "idle" })),
}));

import type { SignedInViewer } from "@/lib/classes/viewer";
import { SignInSecuritySection } from "./SignInSecuritySection";

let identities: { provider: string }[] = [];
const getUserIdentities = vi.fn(async () => ({ data: { identities }, error: null }));

function viewer(): SignedInViewer {
  return {
    status: "signed_in",
    userId: "u1",
    email: "pat@example.com",
    role: "student",
    displayName: "Pat",
    supabase: { auth: { getUserIdentities } },
  } as unknown as SignedInViewer;
}

async function renderSection(demo = false) {
  render(await SignInSecuritySection({ viewer: viewer(), demo }));
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NEXT_PUBLIC_GOOGLE_SIGN_IN", "1");
  identities = [{ provider: "email" }];
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("Sign-in and security: Connected accounts (#710)", () => {
  it("offers Connect Google when Google is not connected", async () => {
    await renderSection();
    expect(screen.getByRole("heading", { level: 3, name: "Connected accounts" })).toBeVisible();
    expect(screen.getByText("Not connected")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Connect Google" })).toBeEnabled();
  });

  it("offers Disconnect when a password still signs the account in", async () => {
    identities = [{ provider: "email" }, { provider: "google" }];
    await renderSection();
    expect(screen.getByText("Connected")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Disconnect Google" })).toBeEnabled();
  });

  it("offers no Disconnect when Google is the only way in, and says why", async () => {
    identities = [{ provider: "google" }];
    await renderSection();
    expect(screen.queryByRole("button", { name: "Disconnect Google" })).toBeNull();
    expect(screen.getByText(/only way into this account/)).toBeInTheDocument();
  });

  it("is hidden for the demo account", async () => {
    await renderSection(true);
    expect(screen.queryByRole("heading", { name: "Connected accounts" })).toBeNull();
    expect(getUserIdentities).not.toHaveBeenCalled();
  });

  it("is hidden while the flag is off", async () => {
    vi.stubEnv("NEXT_PUBLIC_GOOGLE_SIGN_IN", "");
    await renderSection();
    expect(screen.queryByRole("heading", { name: "Connected accounts" })).toBeNull();
    expect(getUserIdentities).not.toHaveBeenCalled();
  });

  it("is hidden when the identities cannot be read", async () => {
    getUserIdentities.mockResolvedValueOnce({ data: null, error: { status: 500 } } as never);
    await renderSection();
    expect(screen.queryByRole("heading", { name: "Connected accounts" })).toBeNull();
    // The password block stands either way.
    expect(screen.getByRole("heading", { level: 3, name: "Password" })).toBeVisible();
  });
});
