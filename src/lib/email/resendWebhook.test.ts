import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SetEmailStatusOutcome } from "@/lib/supabase/emailLog";
import {
  HANDLED_RESEND_EVENTS,
  STATUS_FOR_EVENT,
  TOLERANCE_SECONDS,
  handleResendWebhook,
  isHardBounce,
  verifySvixSignature,
  type ResendWebhookDeps,
  type ResendWebhookStore,
} from "./resendWebhook";

// Not a real secret: the tests sign their own events with it.
const KEY = Buffer.from("unit-test-only-resend-webhook-key-0123456789");
const SECRET = `whsec_${KEY.toString("base64")}`;
const OTHER_SECRET = `whsec_${Buffer.from("some-other-key-entirely-9876543210").toString("base64")}`;
const NOW_MS = Date.UTC(2026, 11, 3, 12, 0, 0);
const NOW = Math.floor(NOW_MS / 1000);
const ADDRESS = "student.private@example.test";
const RESEND_ID = "4ef9a417-02e9-4d39-ad75-9611e0fcc33c";

function sign(secret: string, id: string, timestamp: number, body: string): string {
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  return createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest("base64");
}

function payload(type: string, data: Record<string, unknown> = {}): string {
  return JSON.stringify({
    type,
    created_at: "2026-12-03T12:00:00.000Z",
    data: {
      created_at: "2026-12-03T11:59:58.000Z",
      email_id: RESEND_ID,
      from: "LeaRN <noreply@learnursing.app>",
      to: [ADDRESS],
      subject: "Welcome to LeaRN",
      ...data,
    },
  });
}

interface SignOptions {
  secret?: string;
  id?: string;
  timestamp?: number;
  signature?: string;
  omit?: ("svix-id" | "svix-timestamp" | "svix-signature")[];
  tamper?: (body: string) => string;
}

function signed(body: string, options: SignOptions = {}): Request {
  const id = options.id ?? "msg_2Kq7xYtest";
  const timestamp = options.timestamp ?? NOW;
  const signature =
    options.signature ?? `v1,${sign(options.secret ?? SECRET, id, timestamp, body)}`;
  const headers: Record<string, string> = {
    "svix-id": id,
    "svix-timestamp": String(timestamp),
    "svix-signature": signature,
    "content-type": "application/json",
  };
  for (const name of options.omit ?? []) delete headers[name];
  return new Request("https://learn.example/api/webhooks/resend", {
    method: "POST",
    headers,
    body: options.tamper ? options.tamper(body) : body,
  });
}

function fakeStore(outcome: SetEmailStatusOutcome = "updated") {
  const store = {
    setStatus: vi.fn<ResendWebhookStore["setStatus"]>(async () => outcome),
    suppress: vi.fn<ResendWebhookStore["suppress"]>(async () => true),
  };
  return store;
}

function deps(overrides: Partial<ResendWebhookDeps> = {}) {
  const store = fakeStore();
  const log = vi.fn<ResendWebhookDeps["log"]>();
  const all: ResendWebhookDeps = {
    secret: SECRET,
    store: () => store,
    now: () => NOW_MS,
    log,
    ...overrides,
  };
  return { deps: all, store, log };
}

async function bodyOf(response: Response) {
  return (await response.json()) as Record<string, unknown>;
}

describe("verifySvixSignature", () => {
  const body = payload("email.delivered");
  const base = {
    secret: SECRET,
    id: "msg_1",
    timestamp: String(NOW),
    body,
    nowSeconds: NOW,
  };

  it("accepts the signature Svix would make", () => {
    expect(
      verifySvixSignature({ ...base, signature: `v1,${sign(SECRET, "msg_1", NOW, body)}` }),
    ).toBe(true);
  });

  it("accepts a secret given without the whsec_ prefix", () => {
    const bare = SECRET.slice("whsec_".length);
    expect(
      verifySvixSignature({
        ...base,
        secret: bare,
        signature: `v1,${sign(SECRET, "msg_1", NOW, body)}`,
      }),
    ).toBe(true);
  });

  it("accepts a header holding several signatures when one of them matches", () => {
    const good = sign(SECRET, "msg_1", NOW, body);
    const bad = sign(OTHER_SECRET, "msg_1", NOW, body);
    expect(verifySvixSignature({ ...base, signature: `v1,${bad} v1,${good}` })).toBe(true);
    expect(verifySvixSignature({ ...base, signature: `v1,${bad}  v2,${good}` })).toBe(false);
  });

  it("refuses a signature from another secret, another id or another body", () => {
    expect(
      verifySvixSignature({ ...base, signature: `v1,${sign(OTHER_SECRET, "msg_1", NOW, body)}` }),
    ).toBe(false);
    expect(
      verifySvixSignature({ ...base, signature: `v1,${sign(SECRET, "msg_2", NOW, body)}` }),
    ).toBe(false);
    expect(
      verifySvixSignature({
        ...base,
        signature: `v1,${sign(SECRET, "msg_1", NOW, `${body} `)}`,
      }),
    ).toBe(false);
  });

  it("refuses a timestamp more than five minutes either side of now", () => {
    for (const offset of [-(TOLERANCE_SECONDS + 1), TOLERANCE_SECONDS + 1]) {
      const timestamp = NOW + offset;
      expect(
        verifySvixSignature({
          ...base,
          timestamp: String(timestamp),
          signature: `v1,${sign(SECRET, "msg_1", timestamp, body)}`,
        }),
      ).toBe(false);
    }
    for (const offset of [-TOLERANCE_SECONDS, TOLERANCE_SECONDS]) {
      const timestamp = NOW + offset;
      expect(
        verifySvixSignature({
          ...base,
          timestamp: String(timestamp),
          signature: `v1,${sign(SECRET, "msg_1", timestamp, body)}`,
        }),
      ).toBe(true);
    }
  });

  it("refuses a timestamp that is not whole seconds", () => {
    for (const timestamp of ["", "abc", "1.5", `${NOW}x`, "-1"]) {
      expect(
        verifySvixSignature({
          ...base,
          timestamp,
          signature: `v1,${sign(SECRET, "msg_1", NOW, body)}`,
        }),
      ).toBe(false);
    }
  });

  it("refuses garbage, an empty header and a signature of the wrong length", () => {
    for (const signature of ["", "v1,", "v1", "garbage", "v1,AAAA", ",", "v1,!!!!"]) {
      expect(verifySvixSignature({ ...base, signature })).toBe(false);
    }
  });

  it("refuses everything when the secret decodes to nothing", () => {
    expect(
      verifySvixSignature({
        ...base,
        secret: "whsec_",
        signature: `v1,${sign(SECRET, "msg_1", NOW, body)}`,
      }),
    ).toBe(false);
  });
});

describe("isHardBounce", () => {
  it("is true for a permanent or hard bounce, whatever the case", () => {
    expect(isHardBounce({ type: "Permanent", subType: "General" })).toBe(true);
    expect(isHardBounce({ type: "permanent" })).toBe(true);
    expect(isHardBounce({ type: "HARD" })).toBe(true);
  });

  it("is false for a transient, soft, undetermined or missing bounce type", () => {
    expect(isHardBounce({ type: "Transient", subType: "MailboxFull" })).toBe(false);
    expect(isHardBounce({ type: "soft" })).toBe(false);
    expect(isHardBounce({ type: "Undetermined" })).toBe(false);
    expect(isHardBounce({})).toBe(false);
    expect(isHardBounce(undefined)).toBe(false);
    expect(isHardBounce("Permanent")).toBe(false);
  });
});

describe("handleResendWebhook: who may call it", () => {
  beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => undefined));
  afterEach(() => vi.restoreAllMocks());

  it("answers 503 before reading anything when the secret is not set", async () => {
    const { deps: d, store, log } = deps({ secret: undefined });
    const request = signed(payload("email.delivered"));
    const response = await handleResendWebhook(request, d);
    expect(response.status).toBe(503);
    expect(await bodyOf(response)).toEqual({ error: "webhook_not_configured" });
    expect(request.bodyUsed).toBe(false);
    expect(store.setStatus).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith("error", expect.stringContaining("RESEND_WEBHOOK_SECRET"), {});
  });

  it("treats a blank secret, or one that decodes to nothing, as unset", async () => {
    for (const secret of ["", "   ", "whsec_"]) {
      const { deps: d } = deps({ secret });
      const response = await handleResendWebhook(signed(payload("email.delivered")), d);
      expect(response.status).toBe(503);
    }
  });

  it("logs the missing secret once, not on every delivery", async () => {
    vi.resetModules();
    const fresh = await import("./resendWebhook");
    const { deps: d, log } = deps({ secret: undefined });
    await fresh.handleResendWebhook(signed(payload("email.delivered")), d);
    await fresh.handleResendWebhook(signed(payload("email.delivered")), d);
    await fresh.handleResendWebhook(signed(payload("email.bounced")), d);
    expect(log).toHaveBeenCalledTimes(1);
  });

  it("accepts a correctly signed event", async () => {
    const { deps: d, store } = deps();
    const response = await handleResendWebhook(signed(payload("email.delivered")), d);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await bodyOf(response)).toEqual({ received: true });
    expect(store.setStatus).toHaveBeenCalledWith(RESEND_ID, "delivered", undefined);
  });

  const refusals: [string, () => Request][] = [
    [
      "signed with the wrong secret",
      () => signed(payload("email.delivered"), { secret: OTHER_SECRET }),
    ],
    [
      "a body changed after signing",
      () =>
        signed(payload("email.delivered"), {
          tamper: (body) => body.replace("email.delivered", "email.bounced"),
        }),
    ],
    ["a stale timestamp", () => signed(payload("email.delivered"), { timestamp: NOW - 301 })],
    [
      "a timestamp from the future",
      () => signed(payload("email.delivered"), { timestamp: NOW + 301 }),
    ],
    ["no svix-id", () => signed(payload("email.delivered"), { omit: ["svix-id"] })],
    ["no svix-timestamp", () => signed(payload("email.delivered"), { omit: ["svix-timestamp"] })],
    ["no svix-signature", () => signed(payload("email.delivered"), { omit: ["svix-signature"] })],
    ["a garbage signature", () => signed(payload("email.delivered"), { signature: "v1,nope" })],
  ];

  for (const [name, build] of refusals) {
    it(`answers 400 to ${name}, and writes nothing`, async () => {
      const { deps: d, store, log } = deps();
      const response = await handleResendWebhook(build(), d);
      expect(response.status).toBe(400);
      expect(await bodyOf(response)).toEqual({ error: "invalid_signature" });
      expect(store.setStatus).not.toHaveBeenCalled();
      expect(store.suppress).not.toHaveBeenCalled();
      expect(log).toHaveBeenCalledWith("warn", "signature refused", {});
    });
  }

  it("accepts a header with several signatures when one is valid", async () => {
    const body = payload("email.delivered");
    const good = sign(SECRET, "msg_multi", NOW, body);
    const bad = sign(OTHER_SECRET, "msg_multi", NOW, body);
    const { deps: d, store } = deps();
    const response = await handleResendWebhook(
      signed(body, { id: "msg_multi", signature: `v1,${bad} v1,${good}` }),
      d,
    );
    expect(response.status).toBe(200);
    expect(store.setStatus).toHaveBeenCalledOnce();
  });

  it("answers 400 to a signed body that is not JSON, and never parses an unsigned one", async () => {
    const { deps: d, store } = deps();
    const response = await handleResendWebhook(signed("not json"), d);
    expect(response.status).toBe(400);
    expect(await bodyOf(response)).toEqual({ error: "invalid_payload" });
    expect(store.setStatus).not.toHaveBeenCalled();

    const parse = vi.spyOn(JSON, "parse");
    await handleResendWebhook(signed(payload("email.delivered"), { secret: OTHER_SECRET }), d);
    expect(parse).not.toHaveBeenCalled();
  });
});

describe("handleResendWebhook: what each event does", () => {
  it("handles exactly the events docs/05 §7.7 subscribes the endpoint to", () => {
    expect([...HANDLED_RESEND_EVENTS]).toEqual([
      "email.sent",
      "email.delivered",
      "email.delivery_delayed",
      "email.bounced",
      "email.complained",
      "email.failed",
    ]);
  });

  const mapping: [string, string][] = [
    ["email.sent", "sent"],
    ["email.delivered", "delivered"],
    ["email.delivery_delayed", "delayed"],
    ["email.complained", "complained"],
    ["email.failed", "failed"],
  ];

  for (const [event, status] of mapping) {
    it(`sets ${event} to ${status}`, async () => {
      expect(STATUS_FOR_EVENT[event as keyof typeof STATUS_FOR_EVENT]).toBe(status);
      const { deps: d, store } = deps();
      const response = await handleResendWebhook(signed(payload(event)), d);
      expect(response.status).toBe(200);
      expect(store.setStatus).toHaveBeenCalledWith(RESEND_ID, status, undefined);
    });
  }

  it("suppresses the address on a complaint", async () => {
    const { deps: d, store } = deps();
    await handleResendWebhook(signed(payload("email.complained")), d);
    expect(store.suppress).toHaveBeenCalledWith(ADDRESS, "complained");
  });

  it("marks a hard bounce and suppresses the address", async () => {
    const { deps: d, store } = deps();
    const response = await handleResendWebhook(
      signed(
        payload("email.bounced", {
          bounce: { type: "Permanent", subType: "General", message: `550 ${ADDRESS} unknown` },
        }),
      ),
      d,
    );
    expect(response.status).toBe(200);
    expect(store.setStatus).toHaveBeenCalledWith(RESEND_ID, "bounced", "permanent");
    expect(store.suppress).toHaveBeenCalledWith(ADDRESS, "bounced");
  });

  it("marks a soft bounce and does not suppress", async () => {
    const { deps: d, store } = deps();
    await handleResendWebhook(
      signed(payload("email.bounced", { bounce: { type: "Transient", subType: "MailboxFull" } })),
      d,
    );
    expect(store.setStatus).toHaveBeenCalledWith(RESEND_ID, "bounced", "transient");
    expect(store.suppress).not.toHaveBeenCalled();
  });

  it("marks a bounce with no type and does not suppress", async () => {
    const { deps: d, store } = deps();
    await handleResendWebhook(signed(payload("email.bounced")), d);
    expect(store.setStatus).toHaveBeenCalledWith(RESEND_ID, "bounced", undefined);
    expect(store.suppress).not.toHaveBeenCalled();
  });

  it("keeps only a code-like failure reason, never a sentence", async () => {
    const { deps: d, store } = deps();
    await handleResendWebhook(
      signed(payload("email.failed", { failed: { reason: "reached_daily_quota" } })),
      d,
    );
    expect(store.setStatus).toHaveBeenLastCalledWith(RESEND_ID, "failed", "reached_daily_quota");
    await handleResendWebhook(
      signed(payload("email.failed", { failed: { reason: `Could not send to ${ADDRESS}` } })),
      d,
    );
    expect(store.setStatus).toHaveBeenLastCalledWith(RESEND_ID, "failed", undefined);
  });

  it("suppresses every recipient named, and accepts `to` as a single string", async () => {
    const { deps: d, store } = deps();
    await handleResendWebhook(signed(payload("email.complained", { to: "one@example.test" })), d);
    expect(store.suppress).toHaveBeenCalledWith("one@example.test", "complained");
    store.suppress.mockClear();
    await handleResendWebhook(
      signed(payload("email.complained", { to: ["a@example.test", 7, "b@example.test"] })),
      d,
    );
    expect(store.suppress.mock.calls).toEqual([
      ["a@example.test", "complained"],
      ["b@example.test", "complained"],
    ]);
  });

  it("still suppresses when the status did not move (a repeat, or a hard bounce after a soft one)", async () => {
    const store = fakeStore("unchanged");
    const { deps: d } = deps({ store: () => store });
    const response = await handleResendWebhook(
      signed(payload("email.bounced", { bounce: { type: "Permanent" } })),
      d,
    );
    expect(response.status).toBe(200);
    expect(store.suppress).toHaveBeenCalledWith(ADDRESS, "bounced");
  });

  it("answers 200 and ignores an event type it does not handle", async () => {
    for (const type of ["email.opened", "email.clicked", "email.scheduled", "contact.created"]) {
      const { deps: d, store } = deps();
      const response = await handleResendWebhook(signed(payload(type)), d);
      expect(response.status).toBe(200);
      expect(await bodyOf(response)).toEqual({ received: true });
      expect(store.setStatus).not.toHaveBeenCalled();
    }
  });

  it("answers 200 and ignores a handled event with no email id", async () => {
    const { deps: d, store } = deps();
    for (const email_id of [undefined, "", 42]) {
      const response = await handleResendWebhook(
        signed(payload("email.delivered", { email_id })),
        d,
      );
      expect(response.status).toBe(200);
    }
    const noData = await handleResendWebhook(
      signed(JSON.stringify({ type: "email.delivered" })),
      d,
    );
    expect(noData.status).toBe(200);
    const notObject = await handleResendWebhook(signed("[1,2]"), d);
    expect(notObject.status).toBe(200);
    expect(store.setStatus).not.toHaveBeenCalled();
  });

  it("ignores an email it never sent (another app on the same Resend account) quietly", async () => {
    const store = fakeStore("not_found");
    const { deps: d, log } = deps({ store: () => store });
    for (const event of ["email.delivered", "email.bounced", "email.complained"]) {
      const response = await handleResendWebhook(
        signed(payload(event, { bounce: { type: "Permanent" } })),
        d,
      );
      expect(response.status).toBe(200);
      expect(await bodyOf(response)).toEqual({ received: true });
    }
    expect(store.suppress).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  it("answers 500 when the status cannot be written, so Resend retries", async () => {
    const store = fakeStore();
    store.setStatus.mockRejectedValueOnce(new Error("set_email_status: 57P01"));
    const { deps: d, log } = deps({ store: () => store });
    const response = await handleResendWebhook(signed(payload("email.delivered")), d);
    expect(response.status).toBe(500);
    expect(await bodyOf(response)).toEqual({ error: "update_failed" });
    expect(log).toHaveBeenCalledWith("error", "updating the email status failed", {
      event: "msg_2Kq7xYtest",
      type: "email.delivered",
      error: "set_email_status: 57P01",
    });
  });

  it("answers 500 when the suppression cannot be written, so Resend retries", async () => {
    const store = fakeStore();
    store.suppress.mockRejectedValueOnce(new Error("add_email_suppression: 08006"));
    const { deps: d } = deps({ store: () => store });
    const response = await handleResendWebhook(signed(payload("email.complained")), d);
    expect(response.status).toBe(500);
    expect(await bodyOf(response)).toEqual({ error: "suppress_failed" });
  });

  it("answers 200 when the database refuses the address itself, since a retry cannot help", async () => {
    const store = fakeStore();
    store.suppress.mockRejectedValueOnce(new Error("add_email_suppression: 22023"));
    const { deps: d, log } = deps({ store: () => store });
    const response = await handleResendWebhook(
      signed(payload("email.complained", { to: ["not-an-address"] })),
      d,
    );
    expect(response.status).toBe(200);
    expect(log).toHaveBeenCalledWith("warn", "a recipient could not be suppressed", {
      event: "msg_2Kq7xYtest",
      type: "email.complained",
      resendId: RESEND_ID,
    });
  });

  it("logs a new suppression by Resend id and reason only", async () => {
    const { deps: d, log } = deps();
    await handleResendWebhook(signed(payload("email.complained")), d);
    expect(log).toHaveBeenCalledWith("info", "address suppressed", {
      event: "msg_2Kq7xYtest",
      type: "email.complained",
      resendId: RESEND_ID,
      reason: "complained",
    });
  });

  it("does not log a suppression that was already there", async () => {
    const store = fakeStore();
    store.suppress.mockResolvedValue(false);
    const { deps: d, log } = deps({ store: () => store });
    await handleResendWebhook(signed(payload("email.complained")), d);
    expect(log).not.toHaveBeenCalled();
  });

  it("never logs an address, whatever happens", async () => {
    const lines: unknown[] = [];
    const capture: ResendWebhookDeps["log"] = (...args) => lines.push(args);
    const failing = fakeStore();
    failing.setStatus.mockRejectedValueOnce(new Error(`boom for ${ADDRESS}`));
    failing.suppress.mockRejectedValueOnce(new Error(`add_email_suppression: 22023 ${ADDRESS}`));
    failing.suppress.mockRejectedValueOnce(new Error(`add_email_suppression: 08006 ${ADDRESS}`));
    const runs: [Partial<ResendWebhookDeps>, Request][] = [
      [{ store: () => failing }, signed(payload("email.delivered"))],
      [{ store: () => failing }, signed(payload("email.complained"))],
      [{ store: () => failing }, signed(payload("email.complained"))],
      [{}, signed(payload("email.bounced", { bounce: { type: "Permanent", message: ADDRESS } }))],
      [{}, signed(payload("email.complained"), { secret: OTHER_SECRET })],
      [{}, signed(`{"to":"${ADDRESS}"`)],
    ];
    for (const [overrides, request] of runs) {
      const { deps: d } = deps({ ...overrides, log: capture });
      const response = await handleResendWebhook(request, d);
      expect(JSON.stringify(await response.json())).not.toContain(ADDRESS);
    }
    expect(lines.length).toBeGreaterThan(0);
    expect(JSON.stringify(lines)).not.toContain(ADDRESS);
    expect(JSON.stringify(lines)).not.toContain("example.test");
  });
});
