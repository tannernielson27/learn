import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LoggedEmail, RequiredLoggedEmail } from "@/lib/email/send";
import type { AccountDeletionStore } from "@/lib/supabase/accountDeletion";
import {
  cancelAccountDeletion,
  requestAccountDeletion,
  type DeleteAccountDeps,
} from "./deleteRequest";

const USER = "c4a1e8b2-3f6d-4a90-8c71-5b2e9d0f6a34";
const COLLEAGUE = "0b9f3c1e-7a52-4d0c-9a51-2f6c1d8e4b10";
const AFTER = new Date("2026-12-17T15:30:00Z");

let store: AccountDeletionStore;
let sent: LoggedEmail[];
let sendStatus: "sent" | "failed";
let deps: DeleteAccountDeps;

function form(entries: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(entries)) data.set(key, value);
  return data;
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  sent = [];
  sendStatus = "sent";
  store = {
    preview: vi.fn(),
    request: vi.fn(async () => ({ outcome: "requested" as const, deleteAfter: AFTER })),
    cancel: vi.fn(async () => "cancelled" as const),
  };
  deps = {
    userId: USER,
    email: "sam@example.test",
    demo: false,
    take: vi.fn(async () => "ok" as const),
    store: () => store,
    send: () => async (email) => {
      sent.push(email);
      return sendStatus === "sent"
        ? { status: "sent", logId: "l1", resendId: "r1" }
        : { status: "failed", logId: "l1", errorKind: "network", retryable: true };
    },
    link: () => "https://learn.example/account/delete",
  };
});

describe("requestAccountDeletion", () => {
  it("asks, then emails the confirmation at once", async () => {
    const state = await requestAccountDeletion(
      form({ confirmEmail: " Sam@Example.test ", successor: COLLEAGUE, closeWorkspace: "on" }),
      deps,
    );
    expect(state).toEqual({ status: "requested", deleteAfter: AFTER.toISOString() });
    expect(store.request).toHaveBeenCalledWith({ successor: COLLEAGUE, closeWorkspace: true });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      kind: "account_deletion_requested",
      to: "sam@example.test",
      profileId: USER,
      idempotencyKey: `account_deletion_requested:${USER}:2026-12-17`,
    });
    expect((sent[0] as RequiredLoggedEmail | undefined)?.text).toContain(
      "https://learn.example/account/delete",
    );
  });

  it("keeps the request when the email does not go", async () => {
    sendStatus = "failed";
    const state = await requestAccountDeletion(form({ confirmEmail: "sam@example.test" }), deps);
    expect(state.status).toBe("requested");
  });

  it("sends nothing again when it was already asked", async () => {
    store.request = vi.fn(async () => ({
      outcome: "already_requested" as const,
      deleteAfter: AFTER,
    }));
    const state = await requestAccountDeletion(form({ confirmEmail: "sam@example.test" }), deps);
    expect(state.status).toBe("requested");
    expect(sent).toHaveLength(0);
  });

  it("refuses the demo account before anything else", async () => {
    const state = await requestAccountDeletion(form({ confirmEmail: "sam@example.test" }), {
      ...deps,
      demo: true,
    });
    expect(state).toEqual({ status: "error", error: expect.stringMatching(/demo account/) });
    expect(deps.take).not.toHaveBeenCalled();
    expect(store.request).not.toHaveBeenCalled();
  });

  it("counts every try, and stops at the limit or when the limiter cannot answer", async () => {
    deps.take = vi.fn(async () => "rate_limited" as const);
    expect(await requestAccountDeletion(form({ confirmEmail: "sam@example.test" }), deps)).toEqual({
      status: "error",
      error: expect.stringMatching(/Too many tries/),
    });
    deps.take = vi.fn(async () => "unavailable" as const);
    expect(
      (await requestAccountDeletion(form({ confirmEmail: "sam@example.test" }), deps)).status,
    ).toBe("error");
    expect(store.request).not.toHaveBeenCalled();
  });

  it("needs the sign-in address typed", async () => {
    const state = await requestAccountDeletion(form({ confirmEmail: "someone@else.test" }), deps);
    expect(state).toEqual({ status: "error", error: expect.stringMatching(/Type the email/) });
    expect(deps.take).toHaveBeenCalledWith(USER);
    expect(store.request).not.toHaveBeenCalled();
  });

  it.each([
    ["has_subscription", /Billing/],
    ["needs_successor", /Choose the colleague/],
    ["needs_close", /Tick the box/],
    ["platform_owner", /Ask another owner/],
  ] as const)("says what %s means", async (outcome, words) => {
    store.request = vi.fn(async () => ({ outcome, deleteAfter: null }));
    const state = await requestAccountDeletion(form({ confirmEmail: "sam@example.test" }), deps);
    expect(state).toEqual({ status: "error", error: expect.stringMatching(words) });
    expect(sent).toHaveLength(0);
  });

  it("fails gently when the database cannot answer, or gives no date", async () => {
    store.request = vi.fn(async () => {
      throw new Error("request_account_deletion: 08006");
    });
    expect(
      (await requestAccountDeletion(form({ confirmEmail: "sam@example.test" }), deps)).status,
    ).toBe("error");
    store.request = vi.fn(async () => ({ outcome: "requested" as const, deleteAfter: null }));
    expect(
      (await requestAccountDeletion(form({ confirmEmail: "sam@example.test" }), deps)).status,
    ).toBe("error");
  });
});

describe("cancelAccountDeletion", () => {
  it("cancels, and treats nothing pending as done", async () => {
    expect(await cancelAccountDeletion(store)).toEqual({ ok: true });
    store.cancel = vi.fn(async () => "not_pending" as const);
    expect(await cancelAccountDeletion(store)).toEqual({ ok: true });
  });

  it("says so when it cannot", async () => {
    store.cancel = vi.fn(async () => {
      throw new Error("cancel_account_deletion: 08006");
    });
    expect(await cancelAccountDeletion(store)).toEqual({
      ok: false,
      error: expect.stringMatching(/could not be cancelled/),
    });
  });
});
