// #704: the Email section of /account. Current address, a change waiting for its links with a
// Cancel, the form, and what an emailed link came back to say.
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SignedInViewer } from "@/lib/classes/viewer";

vi.mock("@/app/account/email/actions", () => ({
  requestEmailChange: vi.fn(),
  cancelPendingEmailChange: vi.fn(),
}));

import { EmailSection } from "./EmailSection";

let user: Record<string, unknown> | null;
const getUser = vi.fn(async () => ({ data: { user }, error: null }));

function viewer(): SignedInViewer {
  return {
    status: "signed_in",
    userId: "user-1",
    email: "old@school.edu",
    role: "student",
    displayName: null,
    supabase: { auth: { getUser } } as unknown as SignedInViewer["supabase"],
  };
}

async function renderSection(demo = false) {
  render(await EmailSection({ viewer: viewer(), demo }));
}

beforeEach(() => {
  window.history.replaceState(null, "", "/account");
  user = { id: "user-1", identities: [{ provider: "email" }] };
});

describe("EmailSection (#704)", () => {
  it("shows the current address and the form: new address and current password", async () => {
    await renderSection();
    expect(screen.getByText("old@school.edu")).toBeVisible();
    expect(screen.getByLabelText("New email address")).toHaveAttribute("type", "email");
    expect(screen.getByLabelText("Current password")).toHaveAttribute(
      "autocomplete",
      "current-password",
    );
    expect(screen.getByRole("button", { name: "Change email" })).toBeVisible();
  });

  it("shows a change waiting for both addresses, with a Cancel and no form", async () => {
    user = { ...user, new_email: "new@school.edu" };
    await renderSection();
    expect(screen.getByText("Waiting for confirmation from both addresses")).toBeVisible();
    expect(screen.getByText(/new@school\.edu/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Cancel the change" })).toBeVisible();
    expect(screen.queryByLabelText("New email address")).toBeNull();
  });

  it("tells an account with no password to set one first, with the way to", async () => {
    user = { id: "user-1", identities: [{ provider: "google" }] };
    await renderSection();
    expect(screen.getByText(/Set a password first/)).toBeVisible();
    expect(screen.getByRole("link", { name: "Choose a password" })).toHaveAttribute(
      "href",
      "/account/password?next=%2Faccount",
    );
    expect(screen.queryByLabelText("New email address")).toBeNull();
  });

  it("offers the demo account no form", async () => {
    await renderSection(true);
    expect(screen.getByText(/demo account is shared/)).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
    expect(getUser).not.toHaveBeenCalled();
  });

  it.each([
    ["one", /confirmed\. Open the link sent to the other address/],
    ["done", /Your sign-in email is changed/],
    ["failed", /That link did not work/],
  ])("says what a link came back to say: %s", async (result, words) => {
    window.history.replaceState(null, "", `/account?email_change=${result}#email`);
    await renderSection();
    expect(screen.getByText(words)).toBeVisible();
  });

  it("says nothing for a result it does not know", async () => {
    window.history.replaceState(null, "", "/account?email_change=toString");
    await renderSection();
    expect(screen.queryByText(/That link did not work|is changed|is confirmed/)).toBeNull();
  });
});

describe("EmailSection when Supabase Auth cannot answer", () => {
  it("still shows the address and the form", async () => {
    getUser.mockRejectedValueOnce(new Error("down"));
    await renderSection();
    expect(screen.getByText("old@school.edu")).toBeVisible();
    expect(screen.getByLabelText("New email address")).toBeVisible();
  });
});
