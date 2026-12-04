import { describe, expect, it } from "vitest";
import {
  ALWAYS_SENT_LINE,
  EMAIL_CATEGORIES,
  EMAIL_CATEGORY_COPY,
  EMAIL_KINDS,
  EMAIL_KIND_POLICY,
  emailCategoryOf,
  isEmailCategory,
  type EmailKind,
} from "./kinds";

describe("EMAIL_KIND_POLICY (#707)", () => {
  it("classifies every kind, and nothing else", () => {
    expect(Object.keys(EMAIL_KIND_POLICY).sort()).toEqual([...EMAIL_KINDS].sort());
  });

  it.each<EmailKind>([
    "sign_in",
    "sign_in_code",
    "reset",
    "class_invite",
    "workspace_invite",
    "owner_invite",
  ])("keeps sign-in and security mail required: %s", (kind) => {
    expect(EMAIL_KIND_POLICY[kind].required).toBe(true);
    expect(emailCategoryOf(kind)).toBeNull();
  });

  it.each<EmailKind>(["access_granted", "access_revoked"])(
    "keeps payment mail required: %s",
    (kind) => {
      expect(EMAIL_KIND_POLICY[kind]).toEqual({ required: true, reason: "billing" });
    },
  );

  it("makes assignment reminders the one optional kind today", () => {
    const optional = EMAIL_KINDS.filter((kind) => emailCategoryOf(kind) !== null);
    expect(optional).toEqual(["reminder"]);
    expect(emailCategoryOf("reminder")).toBe("assignment_reminders");
  });

  it("names every category, and only uses categories that exist", () => {
    for (const kind of EMAIL_KINDS) {
      const category = emailCategoryOf(kind);
      if (category) expect(EMAIL_CATEGORIES).toContain(category);
    }
    for (const category of EMAIL_CATEGORIES) {
      expect(EMAIL_CATEGORY_COPY[category].label).toMatch(/^[A-Z][a-z ]+$/);
      expect(EMAIL_CATEGORY_COPY[category].description.length).toBeGreaterThan(10);
    }
    expect(ALWAYS_SENT_LINE).toBe("Payment, security and sign-in emails always send.");
  });

  it("tells a category from anything else", () => {
    expect(isEmailCategory("assignment_reminders")).toBe(true);
    expect(isEmailCategory("billing")).toBe(false);
    expect(isEmailCategory(undefined)).toBe(false);
  });
});
