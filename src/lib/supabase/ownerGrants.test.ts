import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";
import { createOwnerGrantStore } from "./ownerGrants";

const OWNER = "o";

function client(answer: { data: unknown; error: unknown }) {
  const rpc = vi.fn(async () => answer);
  return { rpc, store: createOwnerGrantStore({ rpc } as unknown as SupabaseClient<Database>) };
}

describe("createOwnerGrantStore", () => {
  it("gives free access with the owner, the workspace, the kind, the reason and the end", async () => {
    const { rpc, store } = client({
      data: [{ outcome: "granted", grant_id: "g", expires_at: "2031-04-01T06:00:00Z" }],
      error: null,
    });
    await expect(
      store.giveAccess({
        owner: OWNER,
        orgId: "org",
        kind: "beta",
        reason: "Pilot",
        endsOn: "2031-03-31",
      }),
    ).resolves.toEqual({ outcome: "granted", expiresAt: "2031-04-01T06:00:00Z" });
    expect(rpc).toHaveBeenCalledWith("owner_give_access", {
      p_owner: OWNER,
      p_org: "org",
      p_kind: "beta",
      p_reason: "Pilot",
      p_ends: "2031-03-31",
    });
  });

  it("leaves out an end that was not given, and reads an unknown answer as a refusal", async () => {
    const { rpc, store } = client({ data: [{ outcome: "surprise" }], error: null });
    await expect(
      store.giveAccess({
        owner: OWNER,
        orgId: "org",
        kind: "grandfathered",
        reason: "r",
        endsOn: null,
      }),
    ).resolves.toEqual({ outcome: "invalid", expiresAt: null });
    expect(rpc.mock.calls[0]).toEqual([
      "owner_give_access",
      { p_owner: OWNER, p_org: "org", p_kind: "grandfathered", p_reason: "r" },
    ]);
  });

  it("gives a Program through owner_give_program, passing only what was given", async () => {
    const { rpc, store } = client({
      data: [{ outcome: "granted", grant_id: "g", expires_at: "2031-09-01T06:00:00Z" }],
      error: null,
    });
    await expect(
      store.giveProgram({
        owner: OWNER,
        founderEmail: "pia@school.edu",
        kind: "program",
        band: "XL",
        teacherCap: 120,
        startsOn: null,
        endsOn: "2031-08-31",
        contractRef: "INV-1",
        reason: null,
      }),
    ).resolves.toEqual({ outcome: "granted", expiresAt: "2031-09-01T06:00:00Z" });
    expect(rpc).toHaveBeenCalledWith("owner_give_program", {
      p_owner: OWNER,
      p_founder_email: "pia@school.edu",
      p_kind: "program",
      p_band: "XL",
      p_teacher_cap: 120,
      p_ends: "2031-08-31",
      p_contract_ref: "INV-1",
    });
  });

  it("extends and revokes a Program", async () => {
    const extend = client({
      data: [{ outcome: "extended", expires_at: "2032-09-01T06:00:00Z" }],
      error: null,
    });
    await expect(
      extend.store.extendProgram({ owner: OWNER, founderEmail: "p@s.edu", endsOn: "2032-08-31" }),
    ).resolves.toEqual({ outcome: "extended", expiresAt: "2032-09-01T06:00:00Z" });
    expect(extend.rpc).toHaveBeenCalledWith("owner_extend_program", {
      p_owner: OWNER,
      p_founder_email: "p@s.edu",
      p_ends: "2032-08-31",
    });

    const revoke = client({ data: [{ outcome: "revoked", grants_revoked: 2 }], error: null });
    await expect(
      revoke.store.revokeProgram({ owner: OWNER, founderEmail: "p@s.edu", reason: "Ended" }),
    ).resolves.toEqual({ outcome: "revoked", grantsRevoked: 2 });
    expect(revoke.rpc).toHaveBeenCalledWith("owner_revoke_program", {
      p_owner: OWNER,
      p_founder_email: "p@s.edu",
      p_reason: "Ended",
    });
  });

  it("revokes one grant and answers its workspace, kind and founder", async () => {
    const { rpc, store } = client({
      data: [{ outcome: "revoked", org_id: "org", kind: "beta", founder_profile_id: "f" }],
      error: null,
    });
    await expect(store.revokeAccess({ owner: OWNER, grantId: "g", reason: null })).resolves.toEqual(
      { outcome: "revoked", orgId: "org", kind: "beta", founderProfileId: "f" },
    );
    expect(rpc).toHaveBeenCalledWith("owner_revoke_access", { p_owner: OWNER, p_grant_id: "g" });
  });

  it("lists free access, camel-cased", async () => {
    const { store } = client({
      data: [
        {
          grant_id: "g",
          org_id: "org",
          workspace_name: "Ward 4",
          founder_profile_id: null,
          founder_email: null,
          kind: "program",
          teacher_cap: 40,
          expires_at: "2031-09-01T06:00:00Z",
          created_at: "2026-12-03T00:00:00Z",
          granted_by: "program:owner:o",
          reason: null,
          contract_ref: "INV-1",
        },
      ],
      error: null,
    });
    await expect(store.listFreeAccess(OWNER)).resolves.toEqual([
      {
        grantId: "g",
        orgId: "org",
        workspaceName: "Ward 4",
        founderProfileId: null,
        founderEmail: null,
        kind: "program",
        teacherCap: 40,
        expiresAt: "2031-09-01T06:00:00Z",
        grantedBy: "program:owner:o",
        reason: null,
        contractRef: "INV-1",
      },
    ]);
  });

  it("throws an error naming the function and the code, nothing else", async () => {
    const { store } = client({ data: null, error: { code: "42501", message: "secret" } });
    await expect(store.listFreeAccess(OWNER)).rejects.toThrow("owner_list_free_access: 42501");
    await expect(store.revokeAccess({ owner: OWNER, grantId: "g", reason: null })).rejects.toThrow(
      "owner_revoke_access: 42501",
    );
    await expect(
      store.giveAccess({ owner: OWNER, orgId: "o", kind: "beta", reason: "r", endsOn: null }),
    ).rejects.toThrow("owner_give_access: 42501");
    await expect(
      store.giveProgram({
        owner: OWNER,
        founderEmail: "e",
        kind: "program_trial",
        band: "S",
        teacherCap: null,
        startsOn: null,
        endsOn: null,
        contractRef: null,
        reason: null,
      }),
    ).rejects.toThrow("owner_give_program: 42501");
    await expect(
      store.extendProgram({ owner: OWNER, founderEmail: "e", endsOn: "2030-01-01" }),
    ).rejects.toThrow("owner_extend_program: 42501");
    await expect(
      store.revokeProgram({ owner: OWNER, founderEmail: "e", reason: null }),
    ).rejects.toThrow("owner_revoke_program: 42501");
  });

  it("reads no row as a refusal", async () => {
    const { store } = client({ data: [], error: null });
    await expect(store.revokeAccess({ owner: OWNER, grantId: "g", reason: null })).resolves.toEqual(
      { outcome: "not_found", orgId: null, kind: null, founderProfileId: null },
    );
    await expect(store.listFreeAccess(OWNER)).resolves.toEqual([]);
    await expect(
      store.extendProgram({ owner: OWNER, founderEmail: "e", endsOn: "2030-01-01" }),
    ).resolves.toEqual({ outcome: "unknown_founder", expiresAt: null });
    await expect(
      store.revokeProgram({ owner: OWNER, founderEmail: "e", reason: null }),
    ).resolves.toEqual({ outcome: "unknown_founder", grantsRevoked: 0 });
  });
});
