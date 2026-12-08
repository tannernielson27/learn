import { beforeEach, describe, expect, it, vi } from "vitest";

const redirect = vi.hoisted(() =>
  vi.fn((path: string): never => {
    throw new Error(`redirect:${path}`);
  }),
);
vi.mock("next/navigation", () => ({ redirect }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "learn.example" }) }));

const viewer = vi.hoisted(() => ({ current: { status: "signed_out" } as Record<string, unknown> }));
const readViewer = vi.hoisted(() => vi.fn(async () => viewer.current));
vi.mock("@/lib/classes/viewer", () => ({ readViewer }));
vi.mock("@/lib/auth/demoAccount", () => ({ readDemoAccount: () => null }));
vi.mock("@/lib/account/deleteLimit", () => ({ takeAccountDelete: async () => "ok" }));
vi.mock("@/lib/http/siteOrigin", () => ({ canonicalSiteOrigin: () => "https://learn.example" }));

const sendLoggedEmail = vi.hoisted(() =>
  vi.fn(async () => ({ status: "sent" as const, logId: "l", resendId: "r" })),
);
vi.mock("@/lib/email/send", () => ({ sendLoggedEmail }));

const rpc = vi.hoisted(() => vi.fn());

import { cancelDeletionAction, requestDeletionAction } from "./actions";

const ME = "00000000-0000-4000-8000-0000000000a1";

function signedIn(role = "student") {
  viewer.current = {
    status: "signed_in",
    userId: ME,
    email: "sam@example.test",
    role,
    displayName: null,
    supabase: { rpc },
  };
}

function form(entries: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(entries)) data.set(key, value);
  return data;
}

beforeEach(() => {
  vi.clearAllMocks();
  viewer.current = { status: "signed_out" };
});

describe("requestDeletionAction", () => {
  it("sends a visitor to sign in", async () => {
    await expect(requestDeletionAction({ status: "idle" }, form({}))).rejects.toThrow(
      "redirect:/sign-in?next=%2Faccount%2Fdelete",
    );
  });

  it("asks as the session, emails the link to the delete screen, and shows the date", async () => {
    signedIn();
    rpc.mockResolvedValueOnce({
      data: [{ outcome: "requested", delete_after: "2026-12-17T15:30:00+00:00" }],
      error: null,
    });
    await expect(
      requestDeletionAction({ status: "idle" }, form({ confirmEmail: "sam@example.test" })),
    ).rejects.toThrow("redirect:/account/delete");
    expect(readViewer).toHaveBeenCalledWith({ allowPendingDeletion: true });
    expect(rpc).toHaveBeenCalledWith("request_account_deletion", { p_close_workspace: false });
    expect(sendLoggedEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "account_deletion_requested",
        to: "sam@example.test",
        profileId: ME,
        text: expect.stringContaining("https://learn.example/account/delete"),
      }),
    );
  });

  it("returns a refusal to the form", async () => {
    signedIn("instructor");
    rpc.mockResolvedValueOnce({ data: [{ outcome: "needs_close" }], error: null });
    const state = await requestDeletionAction(
      { status: "idle" },
      form({ confirmEmail: "sam@example.test" }),
    );
    expect(state).toEqual({ status: "error", error: expect.stringMatching(/Tick the box/) });
  });
});

describe("cancelDeletionAction", () => {
  it("sends a visitor to sign in", async () => {
    await expect(cancelDeletionAction()).rejects.toThrow("redirect:/sign-in");
  });

  it("cancels and goes home", async () => {
    signedIn("student");
    rpc.mockResolvedValueOnce({ data: "cancelled", error: null });
    await expect(cancelDeletionAction()).rejects.toThrow("redirect:/learn");
    expect(rpc).toHaveBeenCalledWith("cancel_account_deletion");
  });

  it("comes back to say it did not work", async () => {
    signedIn("student");
    vi.spyOn(console, "error").mockImplementation(() => {});
    rpc.mockResolvedValueOnce({ data: null, error: { code: "08006" } });
    await expect(cancelDeletionAction()).rejects.toThrow("redirect:/account/delete?cancel=failed");
  });
});
