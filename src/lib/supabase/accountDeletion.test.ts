import { describe, expect, it, vi } from "vitest";
import { createAccountDeletionMailStore, createAccountDeletionStore } from "./accountDeletion";

function clientAnswering(answer: { data: unknown; error: unknown }) {
  const rpc = vi.fn(async () => answer);
  return { rpc, client: { rpc } as never };
}

describe("createAccountDeletionStore", () => {
  it("reads the preview's one row", async () => {
    const { rpc, client } = clientAnswering({
      data: [{ role: "student", class_count: 2, colleagues: [] }],
      error: null,
    });
    const preview = await createAccountDeletionStore(client).preview();
    expect(rpc).toHaveBeenCalledWith("account_deletion_preview");
    expect(preview).toMatchObject({ role: "student", classCount: 2 });
  });

  it("fails with the code only, and on no row", async () => {
    const failing = clientAnswering({ data: null, error: { code: "42501", message: "x@y" } });
    await expect(createAccountDeletionStore(failing.client).preview()).rejects.toThrow(
      "account_deletion_preview: 42501",
    );
    const empty = clientAnswering({ data: [], error: null });
    await expect(createAccountDeletionStore(empty.client).preview()).rejects.toThrow("no row");
  });

  it("asks with the successor and the close agreement", async () => {
    const { rpc, client } = clientAnswering({
      data: [{ outcome: "requested", delete_after: "2026-12-17T15:30:00+00:00" }],
      error: null,
    });
    const answer = await createAccountDeletionStore(client).request({
      successor: "s-1",
      closeWorkspace: true,
    });
    expect(rpc).toHaveBeenCalledWith("request_account_deletion", {
      p_successor: "s-1",
      p_close_workspace: true,
    });
    expect(answer).toEqual({
      outcome: "requested",
      deleteAfter: new Date("2026-12-17T15:30:00Z"),
    });
  });

  it("leaves the successor out when there is none, and reads a refusal", async () => {
    const { rpc, client } = clientAnswering({
      data: [{ outcome: "needs_close", delete_after: null }],
      error: null,
    });
    const answer = await createAccountDeletionStore(client).request({
      successor: null,
      closeWorkspace: false,
    });
    expect(rpc).toHaveBeenCalledWith("request_account_deletion", { p_close_workspace: false });
    expect(answer).toEqual({ outcome: "needs_close", deleteAfter: null });
  });

  it("refuses an answer it does not know", async () => {
    const { client } = clientAnswering({ data: [{ outcome: "deleted" }], error: null });
    await expect(
      createAccountDeletionStore(client).request({ successor: null, closeWorkspace: false }),
    ).rejects.toThrow("unexpected answer");
    const failing = clientAnswering({ data: null, error: { code: "P0001" } });
    await expect(
      createAccountDeletionStore(failing.client).request({
        successor: null,
        closeWorkspace: false,
      }),
    ).rejects.toThrow("request_account_deletion: P0001");
  });

  it("cancels", async () => {
    const { client } = clientAnswering({ data: "cancelled", error: null });
    await expect(createAccountDeletionStore(client).cancel()).resolves.toBe("cancelled");
    const odd = clientAnswering({ data: "maybe", error: null });
    await expect(createAccountDeletionStore(odd.client).cancel()).rejects.toThrow("unexpected");
    const failing = clientAnswering({ data: null, error: {} });
    await expect(createAccountDeletionStore(failing.client).cancel()).rejects.toThrow(
      "cancel_account_deletion: unknown",
    );
  });
});

describe("createAccountDeletionMailStore", () => {
  it("lists the queue, dropping rows it cannot use", async () => {
    const { client } = clientAnswering({
      data: [
        {
          id: "m1",
          kind: "reminder",
          profile_id: "p1",
          email: "a@example.test",
          delete_after: "2026-12-17T15:30:00+00:00",
        },
        { id: "m2", kind: "other", profile_id: "p2", email: "b@example.test", delete_after: "x" },
        { id: "m3", kind: "deleted", profile_id: "p3", email: null, delete_after: "x" },
      ],
      error: null,
    });
    await expect(createAccountDeletionMailStore(client).due()).resolves.toEqual([
      {
        id: "m1",
        kind: "reminder",
        profileId: "p1",
        email: "a@example.test",
        deleteAfter: new Date("2026-12-17T15:30:00Z"),
      },
    ]);
  });

  it("records a send, with the log row when there is one", async () => {
    const { rpc, client } = clientAnswering({ data: true, error: null });
    const store = createAccountDeletionMailStore(client);
    await expect(store.record("m1", "l1")).resolves.toBe(true);
    expect(rpc).toHaveBeenCalledWith("record_account_deletion_mail", {
      p_id: "m1",
      p_log_id: "l1",
    });
    await store.record("m2", null);
    expect(rpc).toHaveBeenLastCalledWith("record_account_deletion_mail", { p_id: "m2" });
  });

  it("fails with the code only", async () => {
    const { client } = clientAnswering({ data: null, error: { code: "42883" } });
    const store = createAccountDeletionMailStore(client);
    await expect(store.due()).rejects.toThrow("due_account_deletion_mail: 42883");
    await expect(store.record("m1", null)).rejects.toThrow("record_account_deletion_mail: 42883");
  });
});
