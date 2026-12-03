import { describe, expect, it, vi } from "vitest";
import { createEmailLogStore } from "./emailLog";

type Reply = { data?: unknown; error?: { code?: string; message?: string } | null };
type Client = Parameters<typeof createEmailLogStore>[0];

function fakeRpc(...replies: Reply[]) {
  const rpc = vi.fn(async () => ({ error: null, ...(replies.shift() ?? {}) }));
  return { client: { rpc } as unknown as Client, rpc };
}

const ENTRY = { kind: "welcome" as const, to: "ada@school.test", profileId: "p1", causedBy: null };

describe("createEmailLogStore", () => {
  it("starts a send with log_email_send, leaving out what it does not know", async () => {
    const fake = fakeRpc({ data: [{ id: "l1", status: "queued" }] });
    expect(await createEmailLogStore(fake.client).start(ENTRY)).toEqual({
      id: "l1",
      status: "queued",
    });
    expect(fake.rpc).toHaveBeenCalledWith("log_email_send", {
      p_kind: "welcome",
      p_recipient_email: "ada@school.test",
      p_profile_id: "p1",
    });
  });

  it("passes who caused it, and reads a suppressed row", async () => {
    const fake = fakeRpc({ data: [{ id: "l2", status: "suppressed" }] });
    const entry = { ...ENTRY, profileId: null, causedBy: "u1" };
    expect(await createEmailLogStore(fake.client).start(entry)).toEqual({
      id: "l2",
      status: "suppressed",
    });
    expect(fake.rpc).toHaveBeenCalledWith("log_email_send", {
      p_kind: "welcome",
      p_recipient_email: "ada@school.test",
      p_caused_by: "u1",
    });
  });

  it.each([{ data: [] }, { data: [{ id: "l3", status: "sent" }] }, { data: null }])(
    "refuses an answer that is not a fresh row (%j)",
    async (reply) => {
      const fake = fakeRpc(reply);
      await expect(createEmailLogStore(fake.client).start(ENTRY)).rejects.toThrow(
        "log_email_send: no_row",
      );
    },
  );

  it("names the function and the code, never the address, when the database refuses", async () => {
    const fake = fakeRpc({ error: { code: "22023", message: "no recipient ada@school.test" } });
    const error = await createEmailLogStore(fake.client)
      .start(ENTRY)
      .catch((e: Error) => e);
    expect((error as Error).message).toBe("log_email_send: 22023");
  });

  it("records a sent row with Resend's id, and a failed one with its kind", async () => {
    const fake = fakeRpc({ data: "sent" }, { data: "failed" });
    const store = createEmailLogStore(fake.client);
    await store.finish("l1", { resendId: "re_1" });
    await store.finish("l2", { errorKind: "network" });
    expect(fake.rpc).toHaveBeenNthCalledWith(1, "record_email_send", {
      p_id: "l1",
      p_resend_id: "re_1",
    });
    expect(fake.rpc).toHaveBeenNthCalledWith(2, "record_email_send", {
      p_id: "l2",
      p_error_kind: "network",
    });
  });

  it("throws when recording fails", async () => {
    const fake = fakeRpc({ error: { code: "57014" } });
    await expect(
      createEmailLogStore(fake.client).finish("l1", { resendId: "re_1" }),
    ).rejects.toThrow("record_email_send: 57014");
  });

  it("sets a webhook status and reads the outcome", async () => {
    const fake = fakeRpc({ data: "updated" }, { data: "surprise" });
    const store = createEmailLogStore(fake.client);
    expect(await store.setStatus("re_1", "bounced", "permanent")).toBe("updated");
    expect(fake.rpc).toHaveBeenCalledWith("set_email_status", {
      p_resend_id: "re_1",
      p_status: "bounced",
      p_error_kind: "permanent",
    });
    expect(await store.setStatus("re_1", "delivered")).toBe("not_found");
    expect(fake.rpc).toHaveBeenLastCalledWith("set_email_status", {
      p_resend_id: "re_1",
      p_status: "delivered",
    });
  });

  it("suppresses and checks an address", async () => {
    const fake = fakeRpc({ data: true }, { data: false }, { data: true });
    const store = createEmailLogStore(fake.client);
    expect(await store.suppress("ada@school.test", "owner")).toBe(true);
    expect(fake.rpc).toHaveBeenCalledWith("add_email_suppression", {
      p_email: "ada@school.test",
      p_reason: "owner",
    });
    expect(await store.suppress("ada@school.test", "bounced")).toBe(false);
    expect(await store.isSuppressed("ADA@school.test")).toBe(true);
    expect(fake.rpc).toHaveBeenLastCalledWith("is_email_suppressed", {
      p_email: "ADA@school.test",
    });
  });

  it.each(["set_email_status", "add_email_suppression", "is_email_suppressed"])(
    "throws with the code when %s fails",
    async (fn) => {
      const fake = fakeRpc({ error: { code: "42501" } });
      const store = createEmailLogStore(fake.client);
      const run = {
        set_email_status: () => store.setStatus("re_1", "delivered"),
        add_email_suppression: () => store.suppress("a@b.test", "owner"),
        is_email_suppressed: () => store.isSuppressed("a@b.test"),
      }[fn]!;
      await expect(run()).rejects.toThrow(`${fn}: 42501`);
    },
  );
});
