import { describe, expect, it, vi } from "vitest";
import { isForAudience } from "@/components/account/accountSection";

vi.mock("@/app/account/actions", () => ({ leaveClassAction: vi.fn() }));
vi.mock("@/lib/billing/requestAccess", () => ({ readWorkspaceAccessOnce: async () => null }));

import { ACCOUNT_SECTIONS } from "./sections";

describe("Your classes in the account sections (#709)", () => {
  const entry = ACCOUNT_SECTIONS.find((section) => section.id === "your-classes");

  it("is listed for students, under the glossary's name", () => {
    expect(entry).toMatchObject({ title: "Your classes", audience: "student" });
  });

  it("is drawn for a student only: never a teacher or an account with no role", () => {
    const audience = entry?.audience ?? "all";
    expect(isForAudience(audience, "student")).toBe(true);
    expect(isForAudience(audience, "instructor")).toBe(false);
    expect(isForAudience(audience, "admin")).toBe(false);
    expect(isForAudience(audience, null)).toBe(false);
  });
});
