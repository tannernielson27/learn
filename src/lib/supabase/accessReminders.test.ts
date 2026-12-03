import { describe, expect, it, vi } from "vitest";
import { createAccessReminderStore } from "./accessReminders";

type Reply = { data?: unknown; error?: { code?: string; message?: string } | null };
type Client = Parameters<typeof createAccessReminderStore>[0];

function fakeRpc(reply: Reply) {
  const rpc = vi.fn(async () => ({ error: null, ...reply }));
  return { client: { rpc } as unknown as Client, rpc };
}

const GRANT = "00000000-0000-4000-8000-0000000006a1";

describe("createAccessReminderStore", () => {
  it("reads the due list and maps each row", async () => {
    const fake = fakeRpc({
      data: [
        {
          grant_id: GRANT,
          reminder: "owner_30d",
          grant_kind: "program",
          ends_at: "2027-09-01T06:00:00+00:00",
          founder_email: null,
          workspace_name: "State Nursing",
          contract_ref: "INV-1042",
        },
      ],
    });
    expect(await createAccessReminderStore(fake.client).due()).toEqual([
      {
        grantId: GRANT,
        reminder: "owner_30d",
        grantKind: "program",
        endsAt: "2027-09-01T06:00:00+00:00",
        founderEmail: null,
        workspaceName: "State Nursing",
        contractRef: "INV-1042",
      },
    ]);
    expect(fake.rpc).toHaveBeenCalledWith("due_access_reminders");
  });

  it("reads no rows as nothing due", async () => {
    expect(await createAccessReminderStore(fakeRpc({ data: null }).client).due()).toEqual([]);
  });

  it("records one sent reminder with the provider's id", async () => {
    const fake = fakeRpc({ data: true });
    const recorded = await createAccessReminderStore(fake.client).record({
      grantId: GRANT,
      reminder: "founder_7d",
      endsAt: "2026-11-10T06:00:00Z",
      messageId: "re_1",
    });
    expect(recorded).toBe(true);
    expect(fake.rpc).toHaveBeenCalledWith("record_access_reminder", {
      p_grant_id: GRANT,
      p_reminder: "founder_7d",
      p_ends_at: "2026-11-10T06:00:00Z",
      p_message_id: "re_1",
    });
    expect(
      await createAccessReminderStore(fakeRpc({ data: false }).client).record({
        grantId: GRANT,
        reminder: "founder_7d",
        endsAt: "2026-11-10T06:00:00Z",
        messageId: "re_1",
      }),
    ).toBe(false);
  });

  it("names the function and the code on an error, and nothing else", async () => {
    const error = { code: "42501", message: "permission denied for head@school.test" };
    const store = createAccessReminderStore(fakeRpc({ error }).client);
    await expect(store.due()).rejects.toThrow("due_access_reminders: 42501");
    await expect(
      store.record({ grantId: GRANT, reminder: "founder_7d", endsAt: "x", messageId: "y" }),
    ).rejects.toThrow(/^record_access_reminder: 42501$/);
    await expect(createAccessReminderStore(fakeRpc({ error: {} }).client).due()).rejects.toThrow(
      "due_access_reminders: unknown",
    );
  });
});
