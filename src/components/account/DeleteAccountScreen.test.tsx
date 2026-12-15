import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { DeletionPreview } from "@/lib/account/deletion";
import { DeleteAccountScreen, DOWNLOAD_LINK } from "./DeleteAccountScreen";
import { PendingDeletionScreen } from "./PendingDeletionScreen";

const AFTER = new Date("2026-12-17T15:30:00Z");
const COLLEAGUE = "0b9f3c1e-7a52-4d0c-9a51-2f6c1d8e4b10";

function preview(overrides: Partial<DeletionPreview> = {}): DeletionPreview {
  return {
    role: "student",
    workspaceName: null,
    sharedWorkspace: false,
    isFounder: false,
    colleagues: [],
    studentCount: 0,
    studentsDepend: false,
    hasSubscription: false,
    platformOwner: false,
    classCount: 2,
    pendingDeleteAfter: null,
    ...overrides,
  };
}

function renderScreen(props: Partial<Parameters<typeof DeleteAccountScreen>[0]> = {}) {
  return render(
    <DeleteAccountScreen
      email="sam@example.test"
      preview={preview()}
      demo={false}
      deleteAfter={AFTER}
      action={vi.fn(async () => ({ status: "idle" as const }))}
      {...props}
    />,
  );
}

describe("DeleteAccountScreen", () => {
  it("offers Download your data first, then what happens, then the form", () => {
    renderScreen();
    expect(screen.getByRole("heading", { level: 1, name: "Delete your account" })).toBeVisible();
    const download = screen.getByRole("link", { name: "download your data" });
    expect(download).toHaveAttribute("href", DOWNLOAD_LINK);
    const steps = within(screen.getByRole("list")).getAllByRole("listitem");
    expect(steps[0]).toHaveTextContent("deleted on 17 December 2026");
    expect(screen.getByText(/leave your 2 classes/)).toBeVisible();
    const button = screen.getByRole("button", { name: "Delete my account in 14 days" });
    expect(
      download.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getByLabelText("Type your email address to confirm")).toBeRequired();
    expect(screen.getByRole("link", { name: "Keep my account" })).toHaveAttribute(
      "href",
      "/account",
    );
  });

  it("asks a founder with colleagues who takes over", () => {
    renderScreen({
      preview: preview({
        role: "instructor",
        isFounder: true,
        workspaceName: "Ward 4",
        colleagues: [{ id: COLLEAGUE, name: "Ada Lovelace" }],
      }),
    });
    const select = screen.getByLabelText("Who takes over the workspace");
    expect(select).toBeRequired();
    expect(within(select).getByRole("option", { name: "Ada Lovelace" })).toHaveValue(COLLEAGUE);
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("asks the last teacher to agree that the workspace closes", () => {
    renderScreen({
      preview: preview({ role: "instructor", workspaceName: "Ward 4", studentsDepend: true }),
    });
    expect(screen.getByRole("checkbox", { name: /Close "Ward 4"/ })).toBeRequired();
    expect(screen.queryByLabelText("Who takes over the workspace")).toBeNull();
  });

  it("points to Billing instead of offering the form while a subscription runs", () => {
    renderScreen({ preview: preview({ role: "instructor", hasSubscription: true }) });
    expect(screen.getByText(/Cancel it in Billing first/)).toBeVisible();
    expect(screen.getByRole("link", { name: "Go to Billing" })).toHaveAttribute(
      "href",
      "/author/workspace#billing-heading",
    );
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("refuses the demo account and offers no form", () => {
    renderScreen({ demo: true });
    expect(screen.getByText(/demo account is shared/)).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("offers no form on a guess when the database could not say", () => {
    renderScreen({ preview: null });
    expect(screen.getByText(/could not be checked just now/)).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("has no emoji", () => {
    const { container } = renderScreen();
    expect(container.textContent).not.toMatch(/\p{Extended_Pictographic}/u);
  });
});

describe("PendingDeletionScreen", () => {
  it("says the date and offers Cancel deletion and Sign out", () => {
    render(
      <PendingDeletionScreen
        deleteAfter={AFTER}
        cancelAction={vi.fn(async () => {})}
        signOutAction={vi.fn(async () => {})}
      />,
    );
    expect(
      screen.getByText("This account is set to be deleted on 17 December 2026."),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Cancel deletion" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says when cancelling did not go through", () => {
    render(
      <PendingDeletionScreen
        deleteAfter={AFTER}
        cancelAction={vi.fn(async () => {})}
        signOutAction={vi.fn(async () => {})}
        cancelFailed
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(/could not be cancelled/);
  });
});
