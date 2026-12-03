import { describe, expect, it, vi } from "vitest";
import type { LoggedEmail, RequiredLoggedEmail, SendLoggedEmailResult } from "@/lib/email/send";
import { RateLimitUnavailableError } from "@/lib/rateLimit/store";
import { createMemoryRateLimitStore } from "@/lib/rateLimit/testing/memoryStore";
import type { DigestRow } from "./digest";
import {
  DIGEST_LIMITS,
  createDigestLimiter,
  handleOwnerDigest,
  type OwnerDigestDeps,
} from "./digestRoute";

const SECRET = "s".repeat(40);
const URL = "https://learn.example/api/cron/owner-digest";
const NOW = new Date("2026-12-04T14:00:00Z");
const OWNER_A = { profileId: "00000000-0000-4000-8000-0000000006c1", email: "a@learn.example" };
const OWNER_B = { profileId: "00000000-0000-4000-8000-0000000006c2", email: "b@learn.example" };

function row(section: string, values: Partial<DigestRow> = {}): DigestRow {
  return { section, profileId: null, label: null, detail: null, at: null, total: null, ...values };
}

const NEWS: DigestRow[] = [
  row("sign_up", { label: "Ada Lovelace" }),
  row("bounce", { label: "typo@school.edu", detail: "bounced" }),
  row("sends", { total: 7 }),
];

function setup(overrides: Partial<OwnerDigestDeps> = {}, answer?: SendLoggedEmailResult) {
  const sent: LoggedEmail[] = [];
  const send = vi.fn(async (email: LoggedEmail): Promise<SendLoggedEmailResult> => {
    sent.push(email);
    return answer ?? { status: "sent", logId: "l", resendId: "r" };
  });
  const deps: OwnerDigestDeps = {
    secret: SECRET,
    rows: vi.fn(async () => NEWS),
    recipients: vi.fn(async () => [OWNER_A, OWNER_B]),
    send: () => send,
    origin: () => "https://learn.example",
    limiter: createDigestLimiter(createMemoryRateLimitStore()),
    log: vi.fn(),
    now: () => NOW,
    ...overrides,
  };
  return { deps, send, sent };
}

function post(authorization?: string): Request {
  return new Request(URL, {
    method: "POST",
    headers: authorization ? { authorization } : {},
  });
}

const authorised = () => post(`Bearer ${SECRET}`);

describe("handleOwnerDigest", () => {
  it("is not configured without a long enough secret, and reads nothing", async () => {
    const { deps } = setup({ secret: "short" });
    const response = await handleOwnerDigest(authorised(), deps);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "not_configured" });
    expect(deps.rows).not.toHaveBeenCalled();
  });

  it("refuses a wrong or missing secret with 401, and reads and sends nothing", async () => {
    const { deps, send } = setup();
    for (const request of [post("Bearer wrong"), post(), post(SECRET)]) {
      const response = await handleOwnerDigest(request, deps);
      expect(response.status).toBe(401);
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
    expect(deps.rows).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("turns a guesser's 401 into 429 once over the limit", async () => {
    const { deps } = setup({
      limiter: createDigestLimiter(createMemoryRateLimitStore(), {
        ...DIGEST_LIMITS,
        denied: { attempts: 1, windowMs: 60_000 },
      }),
    });
    expect((await handleOwnerDigest(post("Bearer x"), deps)).status).toBe(401);
    expect((await handleOwnerDigest(post("Bearer x"), deps)).status).toBe(429);
  });

  it("still refuses a wrong secret when the limiter cannot answer", async () => {
    const { deps } = setup({
      limiter: {
        takeDenied: async () => {
          throw new RateLimitUnavailableError("down");
        },
        takeRun: async () => true,
      },
    });
    expect((await handleOwnerDigest(post("Bearer x"), deps)).status).toBe(401);
    expect(deps.log).toHaveBeenCalled();
  });

  it("does not run uncounted (503), or over the run limit (429)", async () => {
    const down = setup({
      limiter: {
        takeDenied: async () => true,
        takeRun: async () => {
          throw new RateLimitUnavailableError("down");
        },
      },
    });
    expect((await handleOwnerDigest(authorised(), down.deps)).status).toBe(503);
    const over = setup({ limiter: { takeDenied: async () => true, takeRun: async () => false } });
    expect((await handleOwnerDigest(authorised(), over.deps)).status).toBe(429);
    expect(down.deps.rows).not.toHaveBeenCalled();
  });

  it("sends nothing on a day with nothing to say", async () => {
    const { deps, send } = setup({ rows: vi.fn(async () => [row("sends", { total: 40 })]) });
    const response = await handleOwnerDigest(authorised(), deps);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ skipped: "nothing_to_report", sent: 0 });
    expect(send).not.toHaveBeenCalled();
    expect(deps.recipients).not.toHaveBeenCalled();
  });

  it("asks for the last 24 hours, and sends one digest to each owner", async () => {
    const { deps, sent } = setup();
    const response = await handleOwnerDigest(authorised(), deps);
    expect(await response.json()).toEqual({ owners: 2, sent: 2, suppressed: 0, failed: 0 });
    expect(deps.rows).toHaveBeenCalledWith(new Date("2026-12-03T14:00:00Z"));
    expect(sent.map((email) => [email.kind, email.to, email.profileId])).toEqual([
      ["digest", OWNER_A.email, OWNER_A.profileId],
      ["digest", OWNER_B.email, OWNER_B.profileId],
    ]);
    expect(sent[0]!.idempotencyKey).toBe(`digest:${OWNER_A.profileId}:2026-12-04`);
    // The digest always sends, so it carries its rendered parts (#707).
    const first = sent[0] as RequiredLoggedEmail;
    expect(first.subject).toBe("LeaRN today: 1 sign-up, 1 bounce");
    expect(first.text).toContain("Open People: https://learn.example/owner/people");
    expect(first.text).toContain("7 emails sent in the last day");
  });

  it("counts a suppressed or failed digest, and logs no address", async () => {
    const suppressed = setup({}, { status: "suppressed", logId: "l" });
    expect(await (await handleOwnerDigest(authorised(), suppressed.deps)).json()).toEqual({
      owners: 2,
      sent: 0,
      suppressed: 2,
      failed: 0,
    });
    const failed = setup(
      {},
      { status: "failed", logId: "l", errorKind: "rate_limited", retryable: true },
    );
    expect(await (await handleOwnerDigest(authorised(), failed.deps)).json()).toEqual({
      owners: 2,
      sent: 0,
      suppressed: 0,
      failed: 2,
    });
    expect(JSON.stringify((failed.deps.log as ReturnType<typeof vi.fn>).mock.calls)).not.toContain(
      "@",
    );
  });

  it("answers 500 when the database cannot be read, masking any address", async () => {
    const { deps, send } = setup({
      rows: vi.fn(async () => {
        throw new Error("owner_digest_rows: 42501 for x@y.z");
      }),
    });
    const response = await handleOwnerDigest(authorised(), deps);
    expect(response.status).toBe(500);
    expect(send).not.toHaveBeenCalled();
    expect(JSON.stringify((deps.log as ReturnType<typeof vi.fn>).mock.calls)).toContain(
      "[address]",
    );
  });

  it("logs to the console when no log is given", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const { deps } = setup({ secret: undefined, log: undefined, now: undefined });
    expect((await handleOwnerDigest(authorised(), deps)).status).toBe(503);
    expect(errors).toHaveBeenCalled();
    errors.mockRestore();
  });
});
