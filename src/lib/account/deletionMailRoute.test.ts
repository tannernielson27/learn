import { describe, expect, it, vi } from "vitest";
import type { LoggedEmail, RequiredLoggedEmail, SendLoggedEmailResult } from "@/lib/email/send";
import { RateLimitUnavailableError } from "@/lib/rateLimit/store";
import { createMemoryRateLimitStore } from "@/lib/rateLimit/testing/memoryStore";
import type { AccountDeletionMailStore, QueuedDeletionMail } from "@/lib/supabase/accountDeletion";
import {
  DELETION_MAIL_BATCH,
  createDeletionMailLimiter,
  handleDeletionMail,
  type DeletionMailDeps,
} from "./deletionMailRoute";

const SECRET = "s".repeat(40);
const AFTER = new Date("2026-12-17T15:30:00Z");
const REMINDER: QueuedDeletionMail = {
  id: "m1",
  kind: "reminder",
  profileId: "p1",
  email: "a@example.test",
  deleteAfter: AFTER,
};
const DONE: QueuedDeletionMail = {
  id: "m2",
  kind: "deleted",
  profileId: "p2",
  email: "b@example.test",
  deleteAfter: AFTER,
};

function setup(
  queue: QueuedDeletionMail[] = [REMINDER, DONE],
  answers: SendLoggedEmailResult[] = [],
  overrides: Partial<DeletionMailDeps> = {},
) {
  const sent: LoggedEmail[] = [];
  const store: AccountDeletionMailStore = {
    due: vi.fn(async () => queue),
    record: vi.fn(async () => true),
  };
  const send = vi.fn(async (email: LoggedEmail): Promise<SendLoggedEmailResult> => {
    sent.push(email);
    return answers.shift() ?? { status: "sent", logId: `log-${sent.length}`, resendId: "r" };
  });
  const log = vi.fn();
  const deps: DeletionMailDeps = {
    secret: SECRET,
    store: () => store,
    send: () => send,
    origin: () => "https://learn.example",
    limiter: createDeletionMailLimiter(createMemoryRateLimitStore()),
    log,
    ...overrides,
  };
  return { deps, store, sent, send, log };
}

const post = (authorization?: string) =>
  new Request("https://learn.example/api/cron/account-deletion", {
    method: "POST",
    headers: authorization ? { authorization } : {},
  });
const authorised = () => post(`Bearer ${SECRET}`);

describe("handleDeletionMail", () => {
  it("is not configured without a long enough secret", async () => {
    const { deps, store } = setup([], [], { secret: "short" });
    const response = await handleDeletionMail(authorised(), deps);
    expect(response.status).toBe(503);
    expect(store.due).not.toHaveBeenCalled();
  });

  it("refuses a wrong secret, then rate-limits a guesser", async () => {
    const { deps, store } = setup([], [], {
      limiter: createDeletionMailLimiter(createMemoryRateLimitStore(), {
        denied: { attempts: 1, windowMs: 60_000 },
        runs: { attempts: 6, windowMs: 60_000 },
      }),
    });
    expect((await handleDeletionMail(post("Bearer wrong"), deps)).status).toBe(401);
    expect((await handleDeletionMail(post("Bearer wrong"), deps)).status).toBe(429);
    expect(store.due).not.toHaveBeenCalled();
  });

  it("still refuses a wrong secret when the limiter cannot answer", async () => {
    const limits = createMemoryRateLimitStore();
    limits.failWith(new RateLimitUnavailableError("08006"));
    const { deps } = setup([], [], { limiter: createDeletionMailLimiter(limits) });
    expect((await handleDeletionMail(post(), deps)).status).toBe(401);
    expect((await handleDeletionMail(authorised(), deps)).status).toBe(503);
  });

  it("counts runs", async () => {
    const { deps } = setup([], [], {
      limiter: createDeletionMailLimiter(createMemoryRateLimitStore(), {
        denied: { attempts: 1, windowMs: 60_000 },
        runs: { attempts: 1, windowMs: 60_000 },
      }),
    });
    expect((await handleDeletionMail(authorised(), deps)).status).toBe(200);
    expect((await handleDeletionMail(authorised(), deps)).status).toBe(429);
  });

  it("sends the reminder and the done notice, and records each", async () => {
    const { deps, sent, store } = setup();
    const response = await handleDeletionMail(authorised(), deps);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      due: 2,
      sent: 2,
      suppressed: 0,
      failed: 0,
      unrecorded: 0,
      deferred: 0,
    });
    expect(sent[0]).toMatchObject({
      kind: "account_deletion_reminder",
      to: "a@example.test",
      profileId: "p1",
      idempotencyKey: "account_deletion_reminder:p1:2026-12-17",
    });
    expect((sent[0] as RequiredLoggedEmail | undefined)?.text).toContain(
      "https://learn.example/account/delete",
    );
    expect(sent[1]).toMatchObject({ kind: "account_deleted", profileId: null });
    expect(store.record).toHaveBeenCalledWith("m1", "log-1");
    expect(store.record).toHaveBeenCalledWith("m2", "log-2");
  });

  it("keeps a failed send queued, records a suppressed one, and counts a failed record", async () => {
    const { deps, store, log } = setup(
      [REMINDER, DONE],
      [
        { status: "failed", logId: "l1", errorKind: "network", retryable: true },
        { status: "suppressed", logId: "l2" },
      ],
    );
    store.record = vi.fn(async () => {
      throw new Error("record_account_deletion_mail: 08006 a@example.test");
    });
    const body = await (await handleDeletionMail(authorised(), deps)).json();
    expect(body).toMatchObject({ failed: 1, suppressed: 1, unrecorded: 1, sent: 0 });
    expect(store.record).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(log.mock.calls)).not.toContain("@example.test");
  });

  it("sends at most a batch, and leaves the rest queued", async () => {
    const queue = Array.from({ length: DELETION_MAIL_BATCH + 3 }, (_, i) => ({
      ...REMINDER,
      id: `m${i}`,
    }));
    const { deps, sent } = setup(queue);
    const body = await (await handleDeletionMail(authorised(), deps)).json();
    expect(sent).toHaveLength(DELETION_MAIL_BATCH);
    expect(body.deferred).toBe(3);
  });

  it("answers 500 when the queue cannot be read", async () => {
    const { deps, store } = setup();
    store.due = vi.fn(async () => {
      throw new Error("due_account_deletion_mail: 08006");
    });
    expect((await handleDeletionMail(authorised(), deps)).status).toBe(500);
  });
});
