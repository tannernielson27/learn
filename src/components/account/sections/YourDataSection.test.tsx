import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { SignedInViewer } from "@/lib/classes/viewer";
import { YourDataSection } from "./YourDataSection";

const viewer = (role: SignedInViewer["role"]): SignedInViewer => ({
  status: "signed_in",
  supabase: {} as never,
  userId: "c4a1e8b2-3f6d-4a90-8c71-5b2e9d0f6a34",
  email: "sam@example.test",
  role,
  displayName: "Sam",
});

describe("YourDataSection", () => {
  it("offers a teacher their quizzes, questions and case studies as one file", () => {
    render(<>{YourDataSection({ viewer: viewer("instructor"), demo: false })}</>);
    expect(screen.getByRole("heading", { level: 3, name: "Download your data" })).toBeVisible();
    expect(screen.getByText(/quizzes, questions and case studies you wrote/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Download your data" })).toBeVisible();
    expect(screen.getByText(/once every 10 minutes/)).toBeVisible();
  });

  it("offers a student their classes, answers, scores and practice", () => {
    render(<>{YourDataSection({ viewer: viewer("student"), demo: false })}</>);
    expect(screen.getByText(/your classes, your answers and scores/)).toBeVisible();
    expect(screen.getByText(/after the results are shown/)).toBeVisible();
  });

  it("offers an account with no role its profile", () => {
    render(<>{YourDataSection({ viewer: viewer(null), demo: false })}</>);
    expect(screen.getByText(/your name, email address and when you joined/)).toBeVisible();
  });

  it("says the demo account has nothing to download, and offers no button", () => {
    render(<>{YourDataSection({ viewer: viewer("instructor"), demo: true })}</>);
    expect(
      screen.getByText("The demo account is shared, so it has no data of its own to download."),
    ).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("is anchored where another screen can link to it", () => {
    const { container } = render(
      <>{YourDataSection({ viewer: viewer("student"), demo: false })}</>,
    );
    expect(container.querySelector("#download-your-data")).not.toBeNull();
  });

  it("offers Delete your account after the download, with what it means", () => {
    render(<>{YourDataSection({ viewer: viewer("instructor"), demo: false })}</>);
    const headings = screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
    expect(headings).toEqual(["Download your data", "Delete your account"]);
    expect(screen.getByText(/passes to a colleague, or closes/)).toBeVisible();
    expect(screen.getByRole("link", { name: "Delete your account" })).toHaveAttribute(
      "href",
      "/account/delete",
    );
  });

  it("tells a student and an account with no role what deleting means", () => {
    const { unmount } = render(<>{YourDataSection({ viewer: viewer("student"), demo: false })}</>);
    expect(screen.getByText(/You leave your classes/)).toBeVisible();
    unmount();
    render(<>{YourDataSection({ viewer: viewer(null), demo: false })}</>);
    expect(screen.getByText("Your account is locked for 14 days and then deleted.")).toBeVisible();
  });

  it("offers the demo account no way to delete it", () => {
    render(<>{YourDataSection({ viewer: viewer("student"), demo: true })}</>);
    expect(screen.getByText(/so it cannot be deleted/)).toBeVisible();
    expect(screen.queryByRole("link", { name: "Delete your account" })).toBeNull();
  });
});
