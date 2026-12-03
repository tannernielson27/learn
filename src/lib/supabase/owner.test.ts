import { describe, expect, it, vi } from "vitest";
import { createOwnerStore } from "./owner";

function client(answer: { data: unknown; error: { code?: string } | null }) {
  const rpc = vi.fn(async () => answer);
  return { rpc, store: createOwnerStore({ rpc } as never) };
}

const OWNER = "00000000-0000-4000-8000-000000000687";

describe("createOwnerStore", () => {
  it("asks is_platform_owner with the id and reads only true as yes", async () => {
    const yes = client({ data: true, error: null });
    await expect(yes.store.isPlatformOwner(OWNER)).resolves.toBe(true);
    expect(yes.rpc).toHaveBeenCalledWith("is_platform_owner", { p_profile: OWNER });
    await expect(client({ data: "true", error: null }).store.isPlatformOwner(OWNER)).resolves.toBe(
      false,
    );
    await expect(
      client({ data: null, error: { code: "42501" } }).store.isPlatformOwner(OWNER),
    ).rejects.toThrow("is_platform_owner: 42501");
  });

  it("lists people with the search only when there is one, and reads the total", async () => {
    const listed = client({ data: [{ profile_id: "p1", total_count: 7 }], error: null });
    await expect(
      listed.store.listPeople({ owner: OWNER, search: "ada", limit: 50, offset: 50 }),
    ).resolves.toEqual({ rows: [{ profile_id: "p1", total_count: 7 }], total: 7 });
    expect(listed.rpc).toHaveBeenCalledWith("owner_list_people", {
      p_owner: OWNER,
      p_search: "ada",
      p_limit: 50,
      p_offset: 50,
    });

    const empty = client({ data: [], error: null });
    await expect(
      empty.store.listPeople({ owner: OWNER, search: "", limit: 50, offset: 0 }),
    ).resolves.toEqual({ rows: [], total: 0 });
    expect(empty.rpc).toHaveBeenCalledWith("owner_list_people", {
      p_owner: OWNER,
      p_limit: 50,
      p_offset: 0,
    });

    await expect(
      client({ data: null, error: { code: "42501" } }).store.listPeople({
        owner: OWNER,
        search: "",
        limit: 50,
        offset: 0,
      }),
    ).rejects.toThrow("owner_list_people: 42501");
  });

  it("adds a person, passing the reason only when there is one", async () => {
    const added = client({
      data: [{ outcome: "added", profile_id: "p1", org_id: "o1" }],
      error: null,
    });
    await expect(
      added.store.addPerson({
        owner: OWNER,
        email: "ada@school.edu",
        name: "Ada",
        destination: "own_workspace_free",
        reason: "Pilot",
      }),
    ).resolves.toEqual({ outcome: "added", profileId: "p1", orgId: "o1" });
    expect(added.rpc).toHaveBeenCalledWith("owner_add_person", {
      p_owner: OWNER,
      p_email: "ada@school.edu",
      p_name: "Ada",
      p_destination: "own_workspace_free",
      p_reason: "Pilot",
    });

    const shared = client({
      data: [{ outcome: "student", profile_id: "p2", org_id: null }],
      error: null,
    });
    await shared.store.addPerson({
      owner: OWNER,
      email: "s@school.edu",
      name: "S",
      destination: "shared_workspace_teacher",
      reason: null,
    });
    expect(shared.rpc.mock.calls[0]).toEqual([
      "owner_add_person",
      {
        p_owner: OWNER,
        p_email: "s@school.edu",
        p_name: "S",
        p_destination: "shared_workspace_teacher",
      },
    ]);
  });

  it("reads an unknown answer or no row as invalid, and an error as a throw", async () => {
    const input = {
      owner: OWNER,
      email: "a@b.c",
      name: "A",
      destination: "shared_workspace_teacher" as const,
      reason: null,
    };
    await expect(
      client({ data: [{ outcome: "surprise" }], error: null }).store.addPerson(input),
    ).resolves.toEqual({ outcome: "invalid", profileId: null, orgId: null });
    await expect(client({ data: [], error: null }).store.addPerson(input)).resolves.toEqual({
      outcome: "invalid",
      profileId: null,
      orgId: null,
    });
    await expect(client({ data: null, error: {} }).store.addPerson(input)).rejects.toThrow(
      "owner_add_person: unknown",
    );
  });
});
