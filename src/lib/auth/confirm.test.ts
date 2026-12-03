import { describe, expect, it, vi } from "vitest";
import {
  confirmLink,
  EMAIL_CHANGE_RESULT_PATHS,
  readConfirmLink,
  spendEmailChangeLink,
} from "./confirm";

const ok = vi.fn(async () => ({ error: null }));

const FAILED = "/sign-in?error=link&next=%2Fauthor";

describe("readConfirmLink", () => {
  it("accepts a token hash of type email and keeps the safe next", () => {
    expect(readConfirmLink({ token_hash: "abc", type: "email", next: "/learn" })).toEqual({
      ok: true,
      tokenHash: "abc",
      type: "email",
      next: "/learn",
    });
  });

  it("never keeps an unsafe next, even with a valid link", () => {
    const read = readConfirmLink({ token_hash: "abc", type: "email", next: "//evil.example" });
    expect(read).toEqual({ ok: true, tokenHash: "abc", type: "email", next: "/author" });
  });

  it.each([
    ["missing token", { type: "email", next: "/author" }],
    ["empty token", { token_hash: "", type: "email", next: "/author" }],
    ["missing type", { token_hash: "abc", next: "/author" }],
    ["unexpected type", { token_hash: "abc", type: "recovery", next: "/author" }],
    ["oversized token", { token_hash: "a".repeat(513), type: "email", next: "/author" }],
    ["repeated token", { token_hash: ["a", "b"], type: "email", next: "/author" }],
  ])("refuses a %s, sending the person to sign-in with next kept", (_name, params) => {
    expect(readConfirmLink(params)).toEqual({ ok: false, failed: FAILED });
  });
});

describe("confirmLink", () => {
  it("verifies the token hash and answers the safe next path", async () => {
    const verify = vi.fn(async () => ({ error: null }));
    const target = await confirmLink(
      { token_hash: "abc", type: "email", next: "/author/banks/1" },
      verify,
    );
    expect(verify).toHaveBeenCalledWith({ token_hash: "abc", type: "email" });
    expect(target).toBe("/author/banks/1");
  });

  it("answers sign-in with a generic reason when verification fails, keeping next", async () => {
    const verify = vi.fn(async () => ({ error: new Error("Token has expired or is invalid") }));
    const target = await confirmLink({ token_hash: "old", type: "email", next: "/author" }, verify);
    expect(target).toBe(FAILED);
    expect(target).not.toContain("expired");
  });

  it("treats a thrown verification as a failed link", async () => {
    const verify = vi.fn(async () => {
      throw new Error("network");
    });
    expect(await confirmLink({ token_hash: "abc", type: "email", next: "/author" }, verify)).toBe(
      FAILED,
    );
  });

  it("never calls Supabase for a link that does not read", async () => {
    const verify = vi.fn(async () => ({ error: null }));
    const target = await confirmLink({ token_hash: null, type: "email", next: "/author" }, verify);
    expect(verify).not.toHaveBeenCalled();
    expect(target).toBe(FAILED);
  });

  it("reads form values as they arrive, ignoring anything that is not a string", async () => {
    const form = new FormData();
    form.set("token_hash", new File(["abc"], "x.txt"));
    form.set("type", "email");
    expect(
      await confirmLink(
        { token_hash: form.get("token_hash"), type: form.get("type"), next: form.get("next") },
        ok,
      ),
    ).toBe(FAILED);
  });
});

describe("an email change link (#704)", () => {
  const LINK = { token_hash: "abc", type: "email_change", next: "/account" };
  const session = { access_token: "a", refresh_token: "r" };
  const user = { id: "user-1", email: "new@school.edu", app_metadata: {} };

  it("is read as its own type", () => {
    expect(readConfirmLink(LINK)).toEqual({
      ok: true,
      tokenHash: "abc",
      type: "email_change",
      next: "/account",
    });
  });

  it("verifies as an email change and, with no session back, is the first of two", async () => {
    const verify = vi.fn(async () => ({ data: { session: null, user: null }, error: null }));
    expect(await spendEmailChangeLink(LINK, verify)).toEqual({
      outcome: "one",
      target: EMAIL_CHANGE_RESULT_PATHS.one,
    });
    expect(verify).toHaveBeenCalledWith({ token_hash: "abc", type: "email_change" });
  });

  it("with a session back, is the last, and hands over the account", async () => {
    const verify = vi.fn(async () => ({ data: { session, user }, error: null }));
    expect(await spendEmailChangeLink(LINK, verify)).toEqual({
      outcome: "done",
      target: EMAIL_CHANGE_RESULT_PATHS.done,
      user,
    });
  });

  it("goes back to the account page saying so when it fails, throws, or is not one", async () => {
    const failed = { outcome: "failed", target: EMAIL_CHANGE_RESULT_PATHS.failed };
    expect(
      await spendEmailChangeLink(LINK, async () => ({ data: null, error: new Error("expired") })),
    ).toEqual(failed);
    expect(await spendEmailChangeLink(LINK, () => Promise.reject(new Error("down")))).toEqual(
      failed,
    );
    expect(await spendEmailChangeLink({ ...LINK, type: "email" }, vi.fn())).toEqual(failed);
    expect(EMAIL_CHANGE_RESULT_PATHS.done).toBe("/account?email_change=done#email");
  });
});
