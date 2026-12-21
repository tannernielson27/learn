import { describe, expect, it, vi } from "vitest";
import {
  ATTEMPT_SAVE_ROUTE,
  KEEPALIVE_BODY_LIMIT,
  postAttemptAnswer,
  saveBodyBytes,
} from "./saveClient";
import { saveAttemptAnswer } from "./saveRoute";
import { SAVE_ROUTE } from "./saveRoute";

const ATTEMPT = "00000000-0000-0000-0000-0000000000a1";
const ITEM = "00000000-0000-0000-0000-0000000000f1";
const ANSWER = { type: "multiple_choice", optionId: "opt_a" };

type Send = (input: string, init: RequestInit) => Promise<Response>;

describe("postAttemptAnswer", () => {
  it("posts JSON to the route the handler serves", async () => {
    expect(ATTEMPT_SAVE_ROUTE).toBe(SAVE_ROUTE);
    const send = vi.fn(async () => Response.json({ savedAt: "2026-09-23T12:00:00Z" }));
    expect(await postAttemptAnswer(ATTEMPT, ITEM, ANSWER, {}, send)).toEqual({ ok: true });
    expect(send).toHaveBeenCalledWith(
      ATTEMPT_SAVE_ROUTE,
      expect.objectContaining({
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ attemptId: ATTEMPT, itemId: ITEM, response: ANSWER }),
      }),
    );
  });

  it("marks a refusal no retry can fix as final, and the rest as retryable", async () => {
    const closed = vi.fn(async () =>
      Response.json({ refusal: "closed", error: "x" }, { status: 409 }),
    );
    expect(await postAttemptAnswer(ATTEMPT, ITEM, ANSWER, {}, closed)).toEqual({
      ok: false,
      refusal: "closed",
      final: true,
    });
    const busy = vi.fn(async () =>
      Response.json({ refusal: "rate_limited", error: "x" }, { status: 429 }),
    );
    expect(await postAttemptAnswer(ATTEMPT, ITEM, ANSWER, {}, busy)).toEqual({
      ok: false,
      refusal: "rate_limited",
      final: false,
    });
  });

  it("retries a network failure or an unreadable error", async () => {
    const offline = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    expect(await postAttemptAnswer(ATTEMPT, ITEM, ANSWER, {}, offline)).toEqual({
      ok: false,
      refusal: "failed",
      final: false,
    });
    const html = vi.fn(async () => new Response("<html>", { status: 502 }));
    expect(await postAttemptAnswer(ATTEMPT, ITEM, ANSWER, {}, html)).toEqual({
      ok: false,
      refusal: "failed",
      final: false,
    });
  });
});

describe("postAttemptAnswer with keepalive (compute pass 2026-12)", () => {
  it("sends an ordinary request unless asked, and a keepalive one when the page goes away", async () => {
    const send = vi.fn<Send>(async () => Response.json({}));
    await postAttemptAnswer(ATTEMPT, ITEM, ANSWER, {}, send);
    expect(send.mock.calls[0]?.[1].keepalive).toBeUndefined();
    await postAttemptAnswer(ATTEMPT, ITEM, ANSWER, { keepalive: true }, send);
    expect(send.mock.calls[1]?.[1]).toEqual(
      expect.objectContaining({
        method: "POST",
        keepalive: true,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ attemptId: ATTEMPT, itemId: ITEM, response: ANSWER }),
      }),
    );
  });

  it("sends a body over the keepalive limit as an ordinary request", async () => {
    const send = vi.fn<Send>(async () => Response.json({}));
    const long = { type: "free_text", text: "x".repeat(KEEPALIVE_BODY_LIMIT) };
    expect(await postAttemptAnswer(ATTEMPT, ITEM, long, { keepalive: true }, send)).toEqual({
      ok: true,
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[1].keepalive).toBeUndefined();
  });

  it("tries once as an ordinary request when the browser refuses the keepalive one", async () => {
    const send = vi
      .fn<Send>(async () => Response.json({}))
      .mockRejectedValueOnce(new TypeError("keepalive quota"));
    expect(await postAttemptAnswer(ATTEMPT, ITEM, ANSWER, { keepalive: true }, send)).toEqual({
      ok: true,
    });
    expect(send.mock.calls.map((call) => call[1].keepalive)).toEqual([true, undefined]);

    const offline = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    expect(await postAttemptAnswer(ATTEMPT, ITEM, ANSWER, { keepalive: true }, offline)).toEqual({
      ok: false,
      refusal: "failed",
      final: false,
    });
    expect(offline).toHaveBeenCalledTimes(2);
  });

  it("is read by the save route as it is: the route sees an ordinary JSON post", async () => {
    let request: Request | null = null;
    const send = vi.fn(async (input: string, init: RequestInit) => {
      request = new Request(`https://learn.test${input}`, init);
      return Response.json({});
    });
    await postAttemptAnswer(ATTEMPT, ITEM, ANSWER, { keepalive: true }, send);
    const rpc = vi.fn(async () => ({
      data: [{ saved_at: "2026-12-15T12:00:00Z", refusal: null }],
      error: null,
    }));
    const reply = await saveAttemptAnswer(request as unknown as Request, {
      client: async () => ({ rpc }) as never,
    });
    expect(reply.status).toBe(200);
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});

describe("saveBodyBytes (compute pass 2026-12, B9b)", () => {
  it("counts the bytes postAttemptAnswer puts on the wire, for the keepalive budget", async () => {
    const send = vi.fn<Send>(async () => Response.json({}));
    const answer = { type: "extended_text", text: "Résumé of findings" };
    await postAttemptAnswer(ATTEMPT, ITEM, answer, {}, send);
    const body = send.mock.calls[0]?.[1].body as string;
    expect(saveBodyBytes(ATTEMPT, ITEM, answer)).toBe(new TextEncoder().encode(body).byteLength);
    expect(saveBodyBytes(ATTEMPT, ITEM, answer)).toBeGreaterThan(body.length);
  });
});
