// #704: changing the sign-in email, confirmed from both addresses, through the app's mailer.
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LoggedEmail, LoggedEmailSender } from "@/lib/email/send";
import {
  cancelEmailChange,
  EMAIL_CHANGE_DEMO,
  EMAIL_CHANGE_NEEDS_PASSWORD,
  EMAIL_CHANGE_NOT_SENT,
  EMAIL_CHANGE_NOT_STARTED,
  EMAIL_CHANGE_SAME,
  EMAIL_CHANGE_WRONG_PASSWORD,
  EMAIL_CHANGE_ADDRESS_ERROR,
  EMAIL_CHANGE_FROM_KEY,
  emailChangeTokenHash,
  hasPasswordSignIn,
  pendingEmailChange,
  sendEmailChangedNotice,
  startEmailChange,
  type EmailChangeAccount,
  type StartEmailChangeDeps,
} from "./emailChange";

const ENV = { VERCEL_ENV: "production", SITE_URL: "https://learnursing.app" };
const ACCOUNT: EmailChangeAccount = {
  userId: "00000000-0000-4000-8000-000000000704",
  email: "old.address@school.edu",
  demo: false,
  hasPassword: true,
};

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

const GOOD_FORM = () => form({ email: " New.Address@School.edu ", password: "correct horse" });

function sentOk(): ReturnType<LoggedEmailSender> {
  return Promise.resolve({ status: "sent", logId: "log-1", resendId: "re-1" });
}

function deps(overrides: Partial<StartEmailChangeDeps> = {}) {
  const sent: LoggedEmail[] = [];
  const send = vi.fn<LoggedEmailSender>((email) => {
    sent.push(email);
    return sentOk();
  });
  const base: StartEmailChangeDeps = {
    requestHeaders: new Headers(),
    env: ENV,
    take: vi.fn(async () => ({ ok: true as const })),
    checkPassword: vi.fn(async () => ({ error: null })),
    generateLink: vi.fn(async (params) => ({
      data: {
        properties: {
          hashed_token: `returned-${params.type}`,
          email_otp: params.type === "email_change_current" ? "111111" : "222222",
        },
      },
      error: null,
    })),
    remember: vi.fn(async () => ({ error: null })),
    send,
    ...overrides,
  };
  return { deps: base, sent, send };
}

let error: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  error = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  // No log line ever carries an address.
  expect(JSON.stringify(error.mock.calls)).not.toMatch(/school\.edu/i);
  error.mockRestore();
});

describe("emailChangeTokenHash", () => {
  it("is GoTrue's token hash: SHA-224 of the address and the code, in hex", () => {
    expect(emailChangeTokenHash("new@school.edu", "222222")).toBe(
      createHash("sha224").update("new@school.edu222222").digest("hex"),
    );
  });
});

describe("startEmailChange", () => {
  it("refuses the shared demo account before anything else", async () => {
    const { deps: d, send } = deps();
    const result = await startEmailChange({ ...ACCOUNT, demo: true }, GOOD_FORM(), d);
    expect(result).toEqual({ ok: false, error: EMAIL_CHANGE_DEMO });
    expect(d.take).not.toHaveBeenCalled();
    expect(d.checkPassword).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("tells an account with no password to set one first", async () => {
    const { deps: d } = deps();
    const result = await startEmailChange({ ...ACCOUNT, hasPassword: false }, GOOD_FORM(), d);
    expect(result).toEqual({ ok: false, error: EMAIL_CHANGE_NEEDS_PASSWORD });
    expect(d.checkPassword).not.toHaveBeenCalled();
  });

  it("refuses an address that is not one, or is the one it already has", async () => {
    const { deps: d } = deps();
    expect(await startEmailChange(ACCOUNT, form({ email: "nope", password: "x" }), d)).toEqual({
      ok: false,
      error: EMAIL_CHANGE_ADDRESS_ERROR,
      field: "email",
    });
    expect(
      await startEmailChange(ACCOUNT, form({ email: "OLD.address@school.edu", password: "x" }), d),
    ).toEqual({ ok: false, error: EMAIL_CHANGE_SAME, field: "email" });
    expect(d.take).not.toHaveBeenCalled();
  });

  it("refuses a missing password without counting it", async () => {
    const { deps: d } = deps();
    const result = await startEmailChange(ACCOUNT, form({ email: "new@school.edu" }), d);
    expect(result).toEqual({ ok: false, error: EMAIL_CHANGE_WRONG_PASSWORD, field: "password" });
    expect(d.take).not.toHaveBeenCalled();
  });

  it("counts the try against the account's own address before the password is checked", async () => {
    const { deps: d } = deps({
      take: vi.fn(async () => ({ ok: false as const, error: "Too many." })),
    });
    const result = await startEmailChange(ACCOUNT, GOOD_FORM(), d);
    expect(result).toEqual({ ok: false, error: "Too many." });
    expect(d.take).toHaveBeenCalledWith("old.address@school.edu");
    expect(d.checkPassword).not.toHaveBeenCalled();
  });

  it("refuses a wrong password and starts nothing", async () => {
    const { deps: d, send } = deps({
      checkPassword: vi.fn(async () => ({ error: { code: "invalid_credentials", status: 400 } })),
    });
    const result = await startEmailChange(ACCOUNT, GOOD_FORM(), d);
    expect(result).toEqual({ ok: false, error: EMAIL_CHANGE_WRONG_PASSWORD, field: "password" });
    expect(d.checkPassword).toHaveBeenCalledWith({
      email: "old.address@school.edu",
      password: "correct horse",
    });
    expect(d.generateLink).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("treats a password check that throws as a wrong password", async () => {
    const { deps: d } = deps({ checkPassword: vi.fn(() => Promise.reject(new Error("down"))) });
    expect(await startEmailChange(ACCOUNT, GOOD_FORM(), d)).toMatchObject({
      ok: false,
      field: "password",
    });
  });

  it("sends both confirmation emails through the logged mailer, each with its own link", async () => {
    const { deps: d, sent } = deps();
    const result = await startEmailChange(ACCOUNT, GOOD_FORM(), d);
    expect(result).toEqual({ ok: true, newEmail: "new.address@school.edu" });

    expect(d.generateLink).toHaveBeenCalledWith({
      type: "email_change_current",
      email: "old.address@school.edu",
      newEmail: "new.address@school.edu",
    });
    expect(d.generateLink).toHaveBeenCalledWith({
      type: "email_change_new",
      email: "old.address@school.edu",
      newEmail: "new.address@school.edu",
    });
    expect(d.remember).toHaveBeenCalledWith("old.address@school.edu");

    expect(sent.map((email) => [email.kind, email.to, email.profileId])).toEqual([
      ["email_change_current", "old.address@school.edu", ACCOUNT.userId],
      ["email_change_new", "new.address@school.edu", ACCOUNT.userId],
    ]);
    const [current, fresh] = sent;
    // The current address's link carries the hash GoTrue returned for it.
    expect(current!.text).toContain(
      "https://learnursing.app/auth/confirm?next=%2Faccount&token_hash=returned-email_change_current&type=email_change",
    );
    expect(current!.text).toContain("new.address@school.edu");
    // The new address's is the hash GoTrue stored, of the new address and its code.
    expect(fresh!.text).toContain(
      `token_hash=${emailChangeTokenHash("new.address@school.edu", "222222")}&type=email_change`,
    );
    expect(fresh!.text).not.toContain("returned-email_change_new");
  });

  it("refuses with one sentence when the address is taken or the link cannot be made", async () => {
    for (const failure of [{ code: "email_exists", status: 422 }, { status: 500 }]) {
      const { deps: d, send } = deps({
        generateLink: vi.fn(async () => ({ data: null, error: failure })),
      });
      expect(await startEmailChange(ACCOUNT, GOOD_FORM(), d)).toEqual({
        ok: false,
        error: EMAIL_CHANGE_NOT_STARTED,
        field: "email",
      });
      expect(send).not.toHaveBeenCalled();
    }
  });

  it("refuses when a link comes back without its token, or remembering fails", async () => {
    const { deps: noToken } = deps({
      generateLink: vi.fn(async () => ({ data: { properties: {} }, error: null })),
    });
    expect(await startEmailChange(ACCOUNT, GOOD_FORM(), noToken)).toMatchObject({
      error: EMAIL_CHANGE_NOT_STARTED,
    });
    const { deps: noMemory, send } = deps({
      remember: vi.fn(async () => ({ error: { status: 500 } })),
    });
    expect(await startEmailChange(ACCOUNT, GOOD_FORM(), noMemory)).toMatchObject({
      error: EMAIL_CHANGE_NOT_STARTED,
    });
    expect(send).not.toHaveBeenCalled();
  });

  it("says so when an email does not go", async () => {
    const { deps: d } = deps({
      send: vi.fn<LoggedEmailSender>(async () => ({ status: "suppressed", logId: "log-1" })),
    });
    expect(await startEmailChange(ACCOUNT, GOOD_FORM(), d)).toEqual({
      ok: false,
      error: EMAIL_CHANGE_NOT_SENT,
    });
  });

  it("never throws", async () => {
    const { deps: d } = deps({ generateLink: vi.fn(() => Promise.reject(new Error("boom"))) });
    expect(await startEmailChange(ACCOUNT, GOOD_FORM(), d)).toMatchObject({ ok: false });
  });
});

describe("sendEmailChangedNotice", () => {
  const user = (meta: Record<string, unknown>) => ({
    id: ACCOUNT.userId,
    email: "new.address@school.edu",
    app_metadata: meta,
  });

  it("tells the old address the sign-in email changed, then forgets it", async () => {
    const sent: LoggedEmail[] = [];
    const forget = vi.fn(async () => ({ error: null }));
    const outcome = await sendEmailChangedNotice(
      user({ [EMAIL_CHANGE_FROM_KEY]: "old.address@school.edu" }),
      {
        send: async (email) => {
          sent.push(email);
          return sentOk();
        },
        forget,
      },
    );
    expect(outcome).toBe("sent");
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      kind: "email_changed",
      to: "old.address@school.edu",
      profileId: ACCOUNT.userId,
    });
    expect(sent[0]!.text).toContain("now signs in with new.address@school.edu");
    expect(sent[0]!.text).toContain("support@learnursing.app");
    expect(forget).toHaveBeenCalledOnce();
  });

  it("sends nothing when there is no old address, or it is the address in use", async () => {
    for (const meta of [
      {},
      { [EMAIL_CHANGE_FROM_KEY]: "new.address@school.edu" },
      { [EMAIL_CHANGE_FROM_KEY]: 7 },
    ]) {
      const send = vi.fn<LoggedEmailSender>(sentOk);
      expect(await sendEmailChangedNotice(user(meta), { send, forget: vi.fn() })).toBe("none");
      expect(send).not.toHaveBeenCalled();
    }
  });

  it("answers failed, and keeps the old address, when the notice does not go", async () => {
    const forget = vi.fn(async () => ({ error: null }));
    const outcome = await sendEmailChangedNotice(
      user({ [EMAIL_CHANGE_FROM_KEY]: "old.address@school.edu" }),
      {
        send: async () => ({
          status: "failed",
          logId: null,
          errorKind: "unavailable",
          retryable: true,
        }),
        forget,
      },
    );
    expect(outcome).toBe("failed");
    expect(forget).not.toHaveBeenCalled();
  });
});

describe("cancelEmailChange", () => {
  it("refuses the demo account", async () => {
    const cancel = vi.fn();
    expect(await cancelEmailChange(true, { cancel, forget: vi.fn() })).toEqual({
      ok: false,
      error: EMAIL_CHANGE_DEMO,
    });
    expect(cancel).not.toHaveBeenCalled();
  });

  it("cancels, forgets the old address, and says when it could not", async () => {
    const forget = vi.fn(async () => ({ error: null }));
    expect(
      await cancelEmailChange(false, { cancel: async () => ({ error: null }), forget }),
    ).toEqual({ ok: true });
    expect(forget).toHaveBeenCalledOnce();
    expect(
      await cancelEmailChange(false, {
        cancel: async () => ({ error: { code: "42501" } }),
        forget,
      }),
    ).toMatchObject({ ok: false });
  });
});

describe("reading the account", () => {
  it("finds a pending change by its new address", () => {
    expect(pendingEmailChange({ new_email: "new@school.edu" })).toBe("new@school.edu");
    expect(pendingEmailChange({ new_email: "" })).toBeNull();
    expect(pendingEmailChange({})).toBeNull();
  });

  it("knows an account signs in with a password by its email identity", () => {
    expect(hasPasswordSignIn({ identities: [{ provider: "email" }] })).toBe(true);
    expect(hasPasswordSignIn({ identities: [{ provider: "google" }] })).toBe(false);
    // Unknown is not "no": the password check still guards the change.
    expect(hasPasswordSignIn({})).toBe(true);
  });
});
