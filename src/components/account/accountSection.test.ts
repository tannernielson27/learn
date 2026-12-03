import { describe, expect, it, vi } from "vitest";
import type { SignedInViewer } from "@/lib/classes/viewer";
import { isForAudience, renderAccountSections, type AccountSectionEntry } from "./accountSection";

function viewerWith(role: SignedInViewer["role"]): SignedInViewer {
  return {
    status: "signed_in",
    supabase: {} as SignedInViewer["supabase"],
    userId: "u1",
    email: "a@b.test",
    role,
    displayName: null,
  };
}

describe("isForAudience", () => {
  it("shows 'all' to everyone, 'teacher' to instructors and admins, 'student' to students", () => {
    expect(isForAudience("all", null)).toBe(true);
    expect(isForAudience("teacher", "instructor")).toBe(true);
    expect(isForAudience("teacher", "admin")).toBe(true);
    expect(isForAudience("teacher", "student")).toBe(false);
    expect(isForAudience("teacher", null)).toBe(false);
    expect(isForAudience("student", "student")).toBe(true);
    expect(isForAudience("student", "instructor")).toBe(false);
    expect(isForAudience("student", null)).toBe(false);
  });
});

describe("renderAccountSections", () => {
  const entries: AccountSectionEntry[] = [
    { id: "a", title: "A", audience: "all", component: () => "a body" },
    { id: "t", title: "T", audience: "teacher", component: async () => "t body" },
    { id: "s", title: "S", audience: "student", component: () => "s body" },
    { id: "none", title: "None", audience: "all", component: () => null },
  ];

  it("keeps the list's order, renders async bodies, and drops a section whose body is null", async () => {
    expect(
      await renderAccountSections(entries, { viewer: viewerWith("admin"), demo: false }),
    ).toEqual([
      { id: "a", title: "A", body: "a body" },
      { id: "t", title: "T", body: "t body" },
    ]);
  });

  it("never renders a section the person is not meant to see", async () => {
    const teacherOnly = vi.fn(() => "secret");
    const result = await renderAccountSections(
      [{ id: "t", title: "T", audience: "teacher", component: teacherOnly }],
      { viewer: viewerWith("student"), demo: false },
    );
    expect(result).toEqual([]);
    expect(teacherOnly).not.toHaveBeenCalled();
  });
});
