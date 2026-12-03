import { describe, expect, it, vi } from "vitest";
import { EmailError, type EmailMessage, type Mailer } from "@/lib/email";
import { SUPPORT_ADDRESS } from "@/lib/email/templates/accessReminder";
import { RateLimitUnavailableError } from "@/lib/rateLimit/store";
import { createMemoryRateLimitStore } from "@/lib/rateLimit/testing/memoryStore";
import {
  ACCESS_REMINDER_BATCH,
  createAccessReminderLimiter,
  handleAccessReminderCron,
  type AccessReminderCronDeps,
  type AccessReminderStore,
  type DueAccessReminder,
} from "./cronRoute";

const SECRET = "s".repeat(40);
const URL = "https://learn.example/api/cron/access-reminders";
const NOW = new Date("2026-11-03T15:05:00Z");

const PASS: DueAccessReminder = {
  grantId: "00000000-0000-4000-8000-0000000006a1",
  reminder: "founder_7d",
  grantKind: "semester",
  endsAt: "2026-11-10T06:00:00Z",
  founderEmail: "head@school.test",
  workspaceName: "Mercy College Nursing",
  contractRef: null,
};
const TRIAL: DueAccessReminder = {
  ...PASS,
  grantId: "00000000-0000-4000-8000-0000000006a2",
  reminder: "founder_1d",
  grantKind: "program_trial",
  endsAt: "2026-11-04T20:00:00Z",
  founderEmail: "dean@college.test",
  workspaceName: "Valley College",
};
const CONTRACT_FOUNDER: DueAccessReminder = {
  ...PASS,
  grantId: "00000000-0000-4000-8000-0000000006a3",
  reminder: "founder_30d",
  grantKind: "program",
  endsAt: "2026-12-01T07:00:00Z",
  founderEmail: "chair@state.test",
  workspaceName: "State Nursing",
};
const CONTRACT_OWNER: DueAccessReminder = {
  ...CONTRACT_FOUNDER,
  reminder: "owner_30d",
  contractRef: "INV-1042",
};

function memoryStore(due: DueAccessReminder[] = [PASS, TRIAL, CONTRACT_FOUNDER, CONTRACT_OWNER]) {
  const recorded: { grantId: string; reminder: string; endsAt: string; messageId: string }[] = [];
  const store: AccessReminderStore = {
    due: vi.fn(async () => due),
    record: vi.fn(async (entry) => {
      recorded.push(entry);
      return true;
    }),
  };
  return { store, recorded };
}

function memoryMailer(fail: (message: EmailMessage) => Error | null = () => null) {
  const sent: EmailMessage[] = [];
  const mailer: Mailer = {
    send: vi.fn(async (message: EmailMessage) => {
      const error = fail(message);
      if (error) throw error;
      sent.push(message);
      return { id: `re_${sent.length}` };
    }),
  };
  return { mailer, sent };
}

function deps(overrides: Partial<AccessReminderCronDeps> = {}) {
  const { store, recorded } = memoryStore();
  const { mailer, sent } = memoryMailer();
  const log = vi.fn();
  const all: AccessReminderCronDeps = {
    secret: SECRET,
    store: () => store,
    mailer: () => mailer,
    origin: () => "https://learn.example",
    limiter: createAccessReminderLimiter(createMemoryRateLimitStore()),
    log,
    now: () => NOW,
    ...overrides,
  };
  return { deps: all, store, recorded, sent, log };
}

function post(authorization?: string): Request {
  return new Request(URL, {
    method: "POST",
    headers: authorization ? { authorization } : {},
  });
}

const authorised = () => post(`Bearer ${SECRET}`);

describe("handleAccessReminderCron: the secret", () => {
  it("is not configured without a CRON_SECRET of at least 32 characters", async () => {
    for (const secret of [undefined, "", "short"]) {
      const { deps: d, store } = deps({ secret });
      const response = await handleAccessReminderCron(authorised(), d);
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ error: "not_configured" });
      expect(store.due).not.toHaveBeenCalled();
    }
  });

  it.each([undefined, "Bearer wrong", `Basic ${SECRET}`, `Bearer ${SECRET} extra`, SECRET])(
    "refuses %j with 401 and reads nothing",
    async (authorization) => {
      const store = vi.fn();
      const mailer = vi.fn();
      const { deps: d } = deps({ store, mailer });
      const response = await handleAccessReminderCron(post(authorization), d);
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: "unauthorized" });
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(store).not.toHaveBeenCalled();
      expect(mailer).not.toHaveBeenCalled();
    },
  );

  it("turns a guesser's 401 into 429 after the shared budget, and still sends nothing", async () => {
    const limiter = createAccessReminderLimiter(createMemoryRateLimitStore(), {
      denied: { attempts: 1, windowMs: 60_000 },
      runs: { attempts: 5, windowMs: 60_000 },
    });
    const { deps: d } = deps({ limiter });
    expect((await handleAccessReminderCron(post("Bearer nope"), d)).status).toBe(401);
    expect((await handleAccessReminderCron(post("Bearer nope"), d)).status).toBe(429);
  });

  it("still answers 401 when the limiter cannot count a wrong secret", async () => {
    const { deps: d, log } = deps({
      limiter: {
        takeDenied: async () => {
          throw new RateLimitUnavailableError("down");
        },
        takeRun: async () => true,
      },
    });
    expect((await handleAccessReminderCron(post("Bearer nope"), d)).status).toBe(401);
    expect(log).toHaveBeenCalled();
  });

  it("does not run when a run cannot be counted, or there have been too many", async () => {
    const down = deps({
      limiter: {
        takeDenied: async () => true,
        takeRun: async () => {
          throw new RateLimitUnavailableError("down");
        },
      },
    });
    expect((await handleAccessReminderCron(authorised(), down.deps)).status).toBe(503);
    expect(down.store.due).not.toHaveBeenCalled();

    const busy = deps({
      limiter: { takeDenied: async () => true, takeRun: async () => false },
    });
    expect((await handleAccessReminderCron(authorised(), busy.deps)).status).toBe(429);
    expect(busy.store.due).not.toHaveBeenCalled();
  });
});

describe("handleAccessReminderCron: a run", () => {
  it("sends each due reminder and answers with counts only", async () => {
    const { deps: d, sent } = deps();
    const response = await handleAccessReminderCron(authorised(), d);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = await response.json();
    expect(body).toEqual({ due: 4, sent: 4, failed: 0, skipped: 0, unrecorded: 0, deferred: 0 });
    expect(JSON.stringify(body)).not.toMatch(/@|Mercy|INV/);
    expect(sent.map((m) => m.to)).toEqual([
      "head@school.test",
      "dean@college.test",
      "chair@state.test",
      SUPPORT_ADDRESS,
    ]);
  });

  it("builds each email: subject, reply-to, the billing link and an idempotency key", async () => {
    const { deps: d, sent } = deps();
    await handleAccessReminderCron(authorised(), d);
    const [pass, trial, contract, owner] = sent;

    expect(pass.subject).toBe("Your semester pass ends in 6 days");
    expect(pass.replyTo).toBe(SUPPORT_ADDRESS);
    expect(pass.text).toContain("https://learn.example/author/workspace#billing-heading");
    expect(pass.idempotencyKey).toBe(
      "access-reminder:00000000-0000-4000-8000-0000000006a1:founder_7d:1794290400",
    );

    expect(trial.subject).toBe("Your Program trial ends tomorrow");
    expect(trial.replyTo).toBe(SUPPORT_ADDRESS);

    expect(contract.subject).toBe("Your Program contract runs through 30 November 2026");
    expect(contract.text).toContain("reply to this email and we will send the renewal invoice");

    expect(owner.subject).toBe(
      "Program for State Nursing ends 30 November 2026: send the renewal invoice",
    );
    expect(owner.replyTo).toBeUndefined();
    expect(owner.text).toContain("Contract reference: INV-1042");
  });

  it("records each one only after the mailer accepted it, with the provider's id", async () => {
    const order: string[] = [];
    const store: AccessReminderStore = {
      due: async () => [PASS, TRIAL],
      record: vi.fn(async (entry) => {
        order.push(`record:${entry.reminder}`);
        return true;
      }),
    };
    const mailer: Mailer = {
      send: vi.fn(async (message: EmailMessage) => {
        order.push(`send:${message.subject}`);
        return { id: "re_1" };
      }),
    };
    await handleAccessReminderCron(
      authorised(),
      deps({ store: () => store, mailer: () => mailer }).deps,
    );
    expect(order).toEqual([
      "send:Your semester pass ends in 6 days",
      "record:founder_7d",
      "send:Your Program trial ends tomorrow",
      "record:founder_1d",
    ]);
    expect(store.record).toHaveBeenCalledWith({
      grantId: PASS.grantId,
      reminder: "founder_7d",
      endsAt: PASS.endsAt,
      messageId: "re_1",
    });
  });

  it("does not record a reminder whose send failed, and goes on with the others", async () => {
    const { store, recorded } = memoryStore();
    const { mailer, sent } = memoryMailer((message) =>
      message.to === "dean@college.test"
        ? new EmailError("unavailable", "Resend answered 503.", { status: 503 })
        : null,
    );
    const { deps: d, log } = deps({ store: () => store, mailer: () => mailer });
    const response = await handleAccessReminderCron(authorised(), d);
    expect(await response.json()).toEqual({
      due: 4,
      sent: 3,
      failed: 1,
      skipped: 0,
      unrecorded: 0,
      deferred: 0,
    });
    expect(sent).toHaveLength(3);
    expect(recorded.map((r) => r.grantId)).not.toContain(TRIAL.grantId);
    expect(recorded).toHaveLength(3);
    // The log names the grant and the error kind, never an address or a workspace.
    const logged = JSON.stringify(log.mock.calls);
    expect(logged).toContain(TRIAL.grantId);
    expect(logged).toContain("unavailable");
    expect(logged).not.toMatch(/@|Valley/);
  });

  it("goes on when a send throws something that is not an EmailError", async () => {
    const { mailer } = memoryMailer((message) =>
      message.to === "head@school.test" ? new TypeError("boom") : null,
    );
    const { deps: d } = deps({ mailer: () => mailer });
    expect(await (await handleAccessReminderCron(authorised(), d)).json()).toMatchObject({
      sent: 3,
      failed: 1,
    });
  });

  it("counts a sent reminder that could not be recorded, and goes on", async () => {
    const { store } = memoryStore([PASS, TRIAL]);
    vi.mocked(store.record).mockImplementationOnce(async () => {
      throw new Error("record_access_reminder: 08006");
    });
    const { deps: d, log } = deps({ store: () => store });
    expect(await (await handleAccessReminderCron(authorised(), d)).json()).toEqual({
      due: 2,
      sent: 2,
      failed: 0,
      skipped: 0,
      unrecorded: 1,
      deferred: 0,
    });
    expect(store.record).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(log.mock.calls)).toContain("08006");
  });

  it("skips a reminder it cannot word, without sending or recording it", async () => {
    const odd = { ...PASS, reminder: "founder_2d" };
    const orphan = { ...TRIAL, founderEmail: null };
    const { store, recorded } = memoryStore([odd, orphan, CONTRACT_OWNER]);
    const { deps: d, sent } = deps({ store: () => store });
    expect(await (await handleAccessReminderCron(authorised(), d)).json()).toEqual({
      due: 3,
      sent: 1,
      failed: 0,
      skipped: 2,
      unrecorded: 0,
      deferred: 0,
    });
    expect(sent.map((m) => m.to)).toEqual([SUPPORT_ADDRESS]);
    expect(recorded).toHaveLength(1);
  });

  it(`sends at most ${ACCESS_REMINDER_BATCH} a run; the rest wait for the next`, async () => {
    const many = Array.from({ length: ACCESS_REMINDER_BATCH + 3 }, (_, i) => ({
      ...PASS,
      grantId: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    }));
    const { store } = memoryStore(many);
    const { deps: d, sent } = deps({ store: () => store });
    expect(await (await handleAccessReminderCron(authorised(), d)).json()).toMatchObject({
      due: ACCESS_REMINDER_BATCH + 3,
      sent: ACCESS_REMINDER_BATCH,
      deferred: 3,
    });
    expect(sent).toHaveLength(ACCESS_REMINDER_BATCH);
  });

  it("answers 500 when the due list cannot be read, and sends nothing", async () => {
    const store: AccessReminderStore = {
      due: async () => {
        throw new Error("due_access_reminders: PGRST301 head@school.test");
      },
      record: vi.fn(),
    };
    const { deps: d, sent, log } = deps({ store: () => store });
    const response = await handleAccessReminderCron(authorised(), d);
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "failed" });
    expect(sent).toHaveLength(0);
    expect(JSON.stringify(log.mock.calls)).not.toContain("head@school.test");
  });

  it("logs to the console by default", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { deps: d } = deps({ secret: undefined, log: undefined });
    await handleAccessReminderCron(authorised(), d);
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  it("uses the current time when none is given", async () => {
    const { deps: d } = deps({ now: undefined });
    expect((await handleAccessReminderCron(authorised(), d)).status).toBe(200);
  });
});
