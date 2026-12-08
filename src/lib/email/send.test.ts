import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryMailer } from "./memory";
import { createMemoryEmailLog } from "./memoryLog";
import {
  createLoggedEmailSender,
  sendLoggedEmail,
  type EmailLogStore,
  type LoggedEmail,
} from "./send";
import { EMAIL_KINDS, EMAIL_KIND_POLICY, emailCategoryOf, type RequiredEmailKind } from "./kinds";
import { createUnsubscribeLinker, verifyUnsubscribeToken } from "./unsubscribe";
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
    const keyed: LoggedEmail = {
      kind: "reminder",
      to: ADDRESS,
      profileId: PROFILE,
      render: () => ({ subject: "Week 5 is open", text: "Hello", html: "<p>Hello</p>" }),
      idempotencyKey: "reminder:a:s:opened",
    };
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

describe("sendLoggedEmail and email preferences (#707)", () => {
  const SECRET = "s".repeat(64);
  const NOW = new Date("2026-12-03T12:00:00Z");
  const linker = createUnsubscribeLinker({
    secret: SECRET,
    origin: "https://learnursing.app",
    now: () => NOW,
  });

  function reminder(overrides: Partial<Extract<LoggedEmail, { kind: "reminder" }>> = {}) {
    const urls: (string | null)[] = [];
    const email: LoggedEmail = {
      kind: "reminder",
      to: ADDRESS,
      profileId: PROFILE,
      idempotencyKey: "reminder:a:s:opened",
      render: (url) => {
        urls.push(url);
        return {
          subject: "Week 5 is open",
          text: `Hello\n${url ?? "no link"}`,
          html: `<p>Hello</p><a href="${url ?? ""}">Turn off</a>`,
        };
      },
      ...overrides,
    };
    return { email, urls };
  }

  it("skips an optional kind the account switched off, logs it, and sends nothing", async () => {
    const mailer = createMemoryMailer();
    const log = createMemoryEmailLog({
      optedOut: [{ profileId: PROFILE, category: "assignment_reminders" }],
    });
    const { email, urls } = reminder();
    const result = await createLoggedEmailSender({ mailer, log, unsubscribe: linker })(email);

    expect(result).toEqual({ status: "skipped", logId: "log-1" });
    expect(mailer.sent()).toHaveLength(0);
    expect(urls).toEqual([]);
    expect(log.rows()[0]).toMatchObject({
      kind: "reminder",
      status: "suppressed",
      errorKind: "opted_out",
      resendId: null,
    });
    expect(log.categoriesChecked()).toEqual(["assignment_reminders"]);
  });

  it("sends an optional kind that is on, with the footer link and both one-click headers", async () => {
    const mailer = createMemoryMailer();
    const log = createMemoryEmailLog();
    const { email, urls } = reminder();
    const result = await createLoggedEmailSender({ mailer, log, unsubscribe: linker })(email);

    expect(result).toMatchObject({ status: "sent" });
    const [sent] = mailer.sent();
    const pageUrl = urls[0]!;
    expect(pageUrl).toMatch(/^https:\/\/learnursing\.app\/email\/unsubscribe\?t=v1\./);
    expect(sent!.html).toContain(pageUrl);
    expect(sent!.text).toContain(pageUrl);
    expect(sent!.headers?.["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    expect(sent!.headers?.["List-Unsubscribe"]).toMatch(
      /^<https:\/\/learnursing\.app\/email\/unsubscribe\/one-click\?t=v1\.[^>]+>$/,
    );
    const token = new URL(pageUrl).searchParams.get("t");
    expect(verifyUnsubscribeToken(token, { secret: SECRET, now: NOW })).toEqual({
      ok: true,
      userId: PROFILE,
      category: "assignment_reminders",
    });
  });

  it("still sends an optional kind when there is no secret, with no link and no headers", async () => {
    const mailer = createMemoryMailer();
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { email, urls } = reminder();
    const noSecret = createUnsubscribeLinker({ secret: null, origin: "https://learnursing.app" });
    const result = await createLoggedEmailSender({
      mailer,
      log: createMemoryEmailLog(),
      unsubscribe: noSecret,
    })(email);

    expect(result).toMatchObject({ status: "sent" });
    expect(urls).toEqual([null]);
    expect(mailer.sent()[0]!.headers).toBeUndefined();
    warned.mockRestore();
  });

  it("sends an optional kind for no account without a link: there is nobody to unsubscribe", async () => {
    const mailer = createMemoryMailer();
    const { email, urls } = reminder({ profileId: null });
    await createLoggedEmailSender({ mailer, log: createMemoryEmailLog(), unsubscribe: linker })(
      email,
    );
    expect(urls).toEqual([null]);
    expect(mailer.sent()[0]!.headers).toBeUndefined();
  });

  it("sends without a link when building one throws, and logs no token or address", async () => {
    const mailer = createMemoryMailer();
    const { email, urls } = reminder();
    const result = await createLoggedEmailSender({
      mailer,
      log: createMemoryEmailLog(),
      unsubscribe: () => {
        throw new TypeError("boom");
      },
    })(email);
    expect(result).toMatchObject({ status: "sent" });
    expect(urls).toEqual([null]);
    expect(everythingLogged()).not.toContain(ADDRESS);
  });

  it.each(EMAIL_KINDS.filter((kind): kind is RequiredEmailKind => emailCategoryOf(kind) === null))(
    "always sends required kind %s, never asks, and never carries the headers",
    async (kind) => {
      const mailer = createMemoryMailer();
      const log = createMemoryEmailLog({
        optedOut: [{ profileId: PROFILE, category: "assignment_reminders" }],
      });
      const result = await createLoggedEmailSender({ mailer, log, unsubscribe: linker })({
        ...EMAIL,
        kind,
      });
      expect(result).toMatchObject({ status: "sent" });
      expect(log.categoriesChecked()).toEqual([null]);
      expect(mailer.sent()[0]!.headers).toBeUndefined();
      expect(EMAIL_KIND_POLICY[kind].required).toBe(true);
    },
  );

  it("renders an optional email with its link on an unlogged send too", async () => {
    const mailer = createMemoryMailer();
    const broken: EmailLogStore = {
      start: () => Promise.reject(new Error("down")),
      finish: () => Promise.resolve(),
    };
    const { email, urls } = reminder();
    const result = await createLoggedEmailSender({ mailer, log: broken, unsubscribe: linker })(
      email,
      { requireLog: false },
    );
    expect(result).toMatchObject({ status: "sent", logId: null });
    expect(urls[0]).toMatch(/\/email\/unsubscribe\?t=/);
    expect(mailer.sent()[0]!.headers).toBeDefined();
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
  it("always send the three account deletion notices, each a kind the log knows", () => {
    for (const kind of [
      "account_deleted",
      "account_deletion_reminder",
      "account_deletion_requested",
    ] as const) {
      expect(EMAIL_KINDS).toContain(kind);
      expect(EMAIL_KIND_POLICY[kind]).toEqual({ required: true, reason: "account" });
      expect(emailCategoryOf(kind)).toBeNull();
    }
  });
});
