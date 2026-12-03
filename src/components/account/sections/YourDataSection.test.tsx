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
});
