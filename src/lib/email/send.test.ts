import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryMailer } from "./memory";
import { createMemoryEmailLog } from "./memoryLog";
import {
  EMAIL_KINDS,
  REQUIRED_EMAIL_KINDS,
  createLoggedEmailSender,
  sendLoggedEmail,
  type EmailLogStore,
  type LoggedEmail,
} from "./send";
import { EmailError, type Mailer } from "./types";

const ADDRESS = "Nurse.Student@School.edu";
const PROFILE = "00000000-0000-4000-8000-000000000684";
const INVITER = "00000000-0000-4000-8000-000000000685";

const EMAIL: LoggedEmail = {
  kind: "welcome",
  to: ADDRESS,
  profileId: PROFILE,
  subject: "Welcome to LeaRN",
  text: "Hello",
  html: "<p>Hello</p>",
};

const logged = vi.spyOn(console, "error").mockImplementation(() => {});
beforeEach(() => logged.mockClear());

function everythingLogged(): string {
  return JSON.stringify(logged.mock.calls);
}

describe("sendLoggedEmail", () => {
  it("logs the send before sending, then stores Resend's id as sent", async () => {
    const mailer = createMemoryMailer();
    const log = createMemoryEmailLog();
    const result = await sendLoggedEmail(EMAIL, { mailer, log });

    expect(result).toEqual({ status: "sent", logId: "log-1", resendId: "memory-1" });
    expect(log.rows()).toEqual([
      {
        id: "log-1",
        kind: "welcome",
        recipientEmail: ADDRESS,
        profileId: PROFILE,
        causedBy: null,
        status: "sent",
        resendId: "memory-1",
        errorKind: null,
      },
    ]);
    expect(mailer.sent()).toHaveLength(1);
    expect(mailer.sent()[0]).toMatchObject({
      to: ADDRESS.toLowerCase(),
      subject: "Welcome to LeaRN",
    });
  });

  it("keys the send on the log row when the caller gives no idempotency key", async () => {
    const mailer = createMemoryMailer();
    await sendLoggedEmail(EMAIL, { mailer, log: createMemoryEmailLog() });
    expect(mailer.sent()[0]!.idempotencyKey).toBe("welcome:log-1");
  });

  it("keeps the caller's idempotency key, so a retried send is not a second email", async () => {
    const mailer = createMemoryMailer();
    const log = createMemoryEmailLog();
    const send = createLoggedEmailSender({ mailer, log });
    const keyed = { ...EMAIL, kind: "reminder" as const, idempotencyKey: "reminder:a:s:opened" };
    await send(keyed);
    await send(keyed);
    expect(mailer.sent()).toHaveLength(1);
    expect(log.rows().map((r) => r.resendId)).toEqual(["memory-1", "memory-1"]);
  });

  it("records who caused it", async () => {
    const log = createMemoryEmailLog();
    await sendLoggedEmail(
      { ...EMAIL, kind: "workspace_invite", profileId: null, causedBy: INVITER },
      { mailer: createMemoryMailer(), log },
    );
    expect(log.rows()[0]).toMatchObject({
      kind: "workspace_invite",
      profileId: null,
      causedBy: INVITER,
    });
  });

  it("refuses a suppressed address: logged as suppressed, nothing sent", async () => {
    const mailer = createMemoryMailer();
    const log = createMemoryEmailLog({ suppressed: ["nurse.student@school.edu"] });
    const result = await sendLoggedEmail(EMAIL, { mailer, log });

    expect(result).toEqual({ status: "suppressed", logId: "log-1" });
    expect(mailer.sent()).toHaveLength(0);
    expect(log.rows()[0]).toMatchObject({ status: "suppressed", resendId: null });
  });

  it("records a mailer failure with its kind and answers failed, without throwing", async () => {
    const log = createMemoryEmailLog();
    const mailer: Mailer = {
      send: async () => {
        throw new EmailError("rate_limited", "Resend said slow down.", {
          status: 429,
          retryAfterSeconds: 30,
        });
      },
    };
    const result = await sendLoggedEmail(EMAIL, { mailer, log });

    expect(result).toEqual({
      status: "failed",
      logId: "log-1",
      errorKind: "rate_limited",
      retryable: true,
      retryAfterSeconds: 30,
    });
    expect(log.rows()[0]).toMatchObject({ status: "failed", errorKind: "rate_limited" });
  });

  it("treats something other than an EmailError as an outage, and never logs its message", async () => {
    const log = createMemoryEmailLog();
    const mailer: Mailer = {
      send: async () => {
        throw new TypeError(`fetch failed for ${ADDRESS}`);
      },
    };
    const result = await sendLoggedEmail(EMAIL, { mailer, log });

    expect(result).toMatchObject({ status: "failed", errorKind: "unavailable", retryable: true });
    expect(log.rows()[0]).toMatchObject({ status: "failed", errorKind: "unavailable" });
    expect(everythingLogged().toLowerCase()).not.toContain("school.edu");
  });

  it("sends nothing when the log cannot be written, and says so", async () => {
    const mailer = createMemoryMailer();
    const log: EmailLogStore = {
      start: async () => {
        throw new Error("log_email_send: 08006");
      },
      finish: vi.fn(async () => {}),
    };
    const result = await sendLoggedEmail(EMAIL, { mailer, log });

    expect(result).toEqual({
      status: "failed",
      logId: null,
      errorKind: "log_unavailable",
      retryable: true,
    });
    expect(mailer.sent()).toHaveLength(0);
    expect(log.finish).not.toHaveBeenCalled();
    expect(everythingLogged()).toContain("[email] logging a send failed");
  });

  it("answers sent when the email went but recording it failed", async () => {
    const mailer = createMemoryMailer();
    const memory = createMemoryEmailLog();
    const log: EmailLogStore = {
      start: memory.start,
      finish: async () => {
        throw new Error("record_email_send: 57014");
      },
    };
    const result = await sendLoggedEmail(EMAIL, { mailer, log });

    expect(result).toEqual({ status: "sent", logId: "log-1", resendId: "memory-1" });
    expect(everythingLogged()).toContain("[email] recording a send failed");
  });

  it("answers failed when recording a failure fails too, and still does not throw", async () => {
    const memory = createMemoryEmailLog();
    const log: EmailLogStore = {
      start: memory.start,
      finish: async () => {
        throw new Error("record_email_send: 57014");
      },
    };
    const mailer: Mailer = {
      send: async () => {
        throw new EmailError("rejected", "Resend refused it.", { status: 422 });
      },
    };
    await expect(sendLoggedEmail(EMAIL, { mailer, log })).resolves.toMatchObject({
      status: "failed",
      errorKind: "rejected",
      retryable: false,
    });
  });

  it("never writes an address to the console", async () => {
    const log: EmailLogStore = {
      start: async () => {
        throw new Error(`log_email_send failed for ${ADDRESS}`);
      },
      finish: async () => {},
    };
    await sendLoggedEmail(EMAIL, { mailer: createMemoryMailer(), log });
    expect(logged).toHaveBeenCalled();
    expect(everythingLogged().toLowerCase()).not.toContain("school.edu");
  });

  it("answers failed when the real dependencies cannot be built", async () => {
    vi.stubEnv("SUPABASE_SECRET_KEY", "");
    try {
      await expect(sendLoggedEmail(EMAIL)).resolves.toMatchObject({
        status: "failed",
        logId: null,
        errorKind: "log_unavailable",
      });
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("sendLoggedEmail with requireLog: false (#686, auth emails)", () => {
  const SIGN_IN: LoggedEmail = { ...EMAIL, kind: "sign_in" };
  const brokenLog = (): EmailLogStore => ({
    start: async () => {
      throw new Error(`log_email_send failed for ${ADDRESS}`);
    },
    finish: vi.fn(async () => {}),
  });

  it("sends anyway when the log cannot be written, with no row, and says so without the address", async () => {
    const mailer = createMemoryMailer();
    const log = brokenLog();
    const result = await sendLoggedEmail(SIGN_IN, { mailer, log }, { requireLog: false });

    expect(result).toEqual({ status: "sent", logId: null, resendId: "memory-1" });
    expect(mailer.sent()).toHaveLength(1);
    expect(mailer.sent()[0]).toMatchObject({ to: ADDRESS.toLowerCase(), subject: EMAIL.subject });
    expect(mailer.sent()[0]!.idempotencyKey).toMatch(/^sign_in:unlogged:[0-9a-f-]{36}$/);
    expect(log.finish).not.toHaveBeenCalled();
    expect(everythingLogged()).toContain("[email] sending without the email log");
    expect(everythingLogged()).toContain("sign_in");
    expect(everythingLogged().toLowerCase()).not.toContain("school.edu");
  });

  it("keeps the caller's idempotency key on an unlogged send", async () => {
    const mailer = createMemoryMailer();
    await sendLoggedEmail(
      { ...SIGN_IN, idempotencyKey: "sign_in:abc" },
      { mailer, log: brokenLog() },
      { requireLog: false },
    );
    expect(mailer.sent()[0]!.idempotencyKey).toBe("sign_in:abc");
  });

  it("answers failed with the mailer's kind when the unlogged send fails too", async () => {
    const mailer: Mailer = {
      send: async () => {
        throw new EmailError("unavailable", "Resend is down.", { status: 503 });
      },
    };
    const result = await sendLoggedEmail(
      SIGN_IN,
      { mailer, log: brokenLog() },
      { requireLog: false },
    );
    expect(result).toMatchObject({ status: "failed", logId: null, errorKind: "unavailable" });
    expect(everythingLogged()).toContain("[email] sending without the email log failed");
  });

  it("still refuses a suppressed address", async () => {
    const mailer = createMemoryMailer();
    const log = createMemoryEmailLog({ suppressed: [ADDRESS] });
    const result = await sendLoggedEmail(SIGN_IN, { mailer, log }, { requireLog: false });
    expect(result).toEqual({ status: "suppressed", logId: "log-1" });
    expect(mailer.sent()).toHaveLength(0);
  });

  it("logs the send as usual when the log works", async () => {
    const mailer = createMemoryMailer();
    const log = createMemoryEmailLog();
    const result = await sendLoggedEmail(SIGN_IN, { mailer, log }, { requireLog: false });
    expect(result).toEqual({ status: "sent", logId: "log-1", resendId: "memory-1" });
    expect(log.rows()[0]).toMatchObject({ kind: "sign_in", status: "sent" });
  });

  it("goes to the mailer alone when the real log cannot be built", async () => {
    // No secret key: no service client. A Resend mailer with no key off-local: a config failure,
    // which shows the send was tried rather than refused for want of a log.
    vi.stubEnv("SUPABASE_SECRET_KEY", "");
    vi.stubEnv("RESEND_API_KEY", "");
    vi.stubEnv("VERCEL", "1");
    try {
      await expect(
        sendLoggedEmail(SIGN_IN, undefined, { requireLog: false }),
      ).resolves.toMatchObject({ status: "failed", logId: null, errorKind: "config" });
      expect(everythingLogged()).toContain("[email] sending without the email log");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("is the default-off: without the option a broken log still sends nothing", async () => {
    const mailer = createMemoryMailer();
    const result = await sendLoggedEmail(SIGN_IN, { mailer, log: brokenLog() });
    expect(result).toMatchObject({ status: "failed", errorKind: "log_unavailable" });
    expect(mailer.sent()).toHaveLength(0);
  });
});

describe("createMemoryEmailLog", () => {
  it("only finishes a queued row, as the SQL does", async () => {
    const log = createMemoryEmailLog();
    const { id } = await log.start({
      kind: "reminder",
      to: "a@b.test",
      profileId: null,
      causedBy: null,
    });
    await log.finish(id, { resendId: "re_1" });
    await log.finish(id, { errorKind: "network" });
    expect(log.rows()[0]).toMatchObject({ status: "sent", resendId: "re_1", errorKind: null });
  });
});

describe("required kinds (#708)", () => {
  it("are the three account deletion notices, and each is a kind the log knows", () => {
    expect([...REQUIRED_EMAIL_KINDS].sort()).toEqual([
      "account_deleted",
      "account_deletion_reminder",
      "account_deletion_requested",
    ]);
    for (const kind of REQUIRED_EMAIL_KINDS) expect(EMAIL_KINDS).toContain(kind);
  });
});
