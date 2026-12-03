import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";
import { createOwnerActionStore } from "./ownerActions";

const OWNER = "o";
const PERSON = "p";

function client(answer: { data: unknown; error: unknown }) {
  const rpc = vi.fn(async () => answer);
  return { rpc, store: createOwnerActionStore({ rpc } as unknown as SupabaseClient<Database>) };
}

describe("createOwnerActionStore", () => {
  it("reads the history and keeps only an object as the detail", async () => {
    const { rpc, store } = client({
      data: [
        {
          source: "email",
          at: "t1",
          action: "sign_in",
          status: "sent",
          actor_profile_id: OWNER,
          actor_kind: "owner",
          detail: {},
        },
        {
          source: "audit",
          at: "t0",
          action: "owner_set_role",
          status: null,
          actor_profile_id: OWNER,
          actor_kind: null,
          detail: [1],
        },
        {
          source: "audit",
          at: "t0",
          action: "x",
          status: undefined,
          actor_kind: "teacher",
          detail: { from_role: "instructor" },
        },
      ],
      error: null,
    });
    await expect(store.history(OWNER, PERSON)).resolves.toEqual([
      {
        source: "email",
        at: "t1",
        action: "sign_in",
        status: "sent",
        actorKind: "owner",
        detail: {},
      },
      {
        source: "audit",
        at: "t0",
        action: "owner_set_role",
        status: null,
        actorKind: "system",
        detail: {},
      },
      {
        source: "audit",
        at: "t0",
        action: "x",
        status: null,
        actorKind: "teacher",
        detail: { from_role: "instructor" },
      },
    ]);
    expect(rpc).toHaveBeenCalledWith("owner_person_history", { p_owner: OWNER, p_profile: PERSON });
    await expect(client({ data: null, error: null }).store.history(OWNER, PERSON)).resolves.toEqual(
      [],
    );
  });

  it("changes a role and reads an unknown answer as invalid", async () => {
    const changed = client({ data: "last_admin", error: null });
    await expect(changed.store.setRole(OWNER, PERSON, "instructor")).resolves.toBe("last_admin");
    expect(changed.rpc).toHaveBeenCalledWith("owner_set_role", {
      p_owner: OWNER,
      p_profile: PERSON,
      p_role: "instructor",
    });
    await expect(
      client({ data: "surprise", error: null }).store.setRole(OWNER, PERSON, "admin"),
    ).resolves.toBe("invalid");
  });

  it("removes from the shared workspace and reads no row as not_found", async () => {
    const removed = client({ data: [{ outcome: "removed", org_id: "n" }], error: null });
    await expect(removed.store.removeFromShared(OWNER, PERSON)).resolves.toBe("removed");
    expect(removed.rpc).toHaveBeenCalledWith("owner_remove_from_shared_workspace", {
      p_owner: OWNER,
      p_profile: PERSON,
    });
    await expect(
      client({ data: [], error: null }).store.removeFromShared(OWNER, PERSON),
    ).resolves.toBe("not_found");
  });

  it("clears a suppression", async () => {
    const cleared = client({ data: "cleared", error: null });
    await expect(cleared.store.clearSuppression(OWNER, "a@b.c")).resolves.toBe("cleared");
    expect(cleared.rpc).toHaveBeenCalledWith("owner_clear_suppression", {
      p_owner: OWNER,
      p_email: "a@b.c",
    });
    await expect(
      client({ data: null, error: null }).store.clearSuppression(OWNER, "a@b.c"),
    ).resolves.toBe("invalid");
  });

  it("records an owner audit event", async () => {
    const { rpc, store } = client({ data: 1, error: null });
    await store.recordAudit({ owner: OWNER, action: "owner_send_sign_in_link", subject: PERSON });
    expect(rpc).toHaveBeenCalledWith("record_audit_event", {
      p_actor: OWNER,
      p_actor_kind: "owner",
      p_action: "owner_send_sign_in_link",
      p_subject_profile: PERSON,
      p_detail: {},
    });
  });

  it("names the function and the code on every error", async () => {
    const { store } = client({ data: null, error: { code: "42501" } });
    await expect(store.history(OWNER, PERSON)).rejects.toThrow("owner_person_history: 42501");
    await expect(store.setRole(OWNER, PERSON, "admin")).rejects.toThrow("owner_set_role: 42501");
    await expect(store.removeFromShared(OWNER, PERSON)).rejects.toThrow(
      "owner_remove_from_shared_workspace: 42501",
    );
    await expect(store.clearSuppression(OWNER, "a@b.c")).rejects.toThrow(
      "owner_clear_suppression: 42501",
    );
    await expect(
      store.recordAudit({ owner: OWNER, action: "owner_resend_invite", subject: PERSON }),
    ).rejects.toThrow("record_audit_event: 42501");
    await expect(
      client({ data: null, error: {} }).store.setRole(OWNER, PERSON, "admin"),
    ).rejects.toThrow("owner_set_role: unknown");
  });
});
