import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";
import { createOwnerDigestStore } from "./ownerDigest";

function client(answer: { data: unknown; error: unknown }) {
  const rpc = vi.fn(async () => answer);
  return { rpc, store: createOwnerDigestStore({ rpc } as unknown as SupabaseClient<Database>) };
}

describe("createOwnerDigestStore", () => {
  it("asks owner_digest_rows from a time and camel-cases the rows", async () => {
    const { rpc, store } = client({
      data: [
        {
          section: "sends",
          profile_id: null,
          org_id: null,
          label: null,
          detail: null,
          at: "t",
          total: "12",
        },
        { section: "sign_up", profile_id: "p", label: "Ada", detail: "instructor", at: "t" },
      ],
      error: null,
    });
    await expect(store.rows(new Date("2026-12-03T14:00:00Z"))).resolves.toEqual([
      { section: "sends", profileId: null, label: null, detail: null, at: "t", total: 12 },
      {
        section: "sign_up",
        profileId: "p",
        label: "Ada",
        detail: "instructor",
        at: "t",
        total: null,
      },
    ]);
    expect(rpc).toHaveBeenCalledWith("owner_digest_rows", { p_since: "2026-12-03T14:00:00.000Z" });
  });

  it("answers no rows for none", async () => {
    await expect(client({ data: null, error: null }).store.rows(new Date())).resolves.toEqual([]);
    await expect(client({ data: null, error: null }).store.recipients()).resolves.toEqual([]);
  });

  it("drops a recipient with no address", async () => {
    const { store } = client({
      data: [
        { profile_id: "a", email: "a@learn.example" },
        { profile_id: "b", email: "" },
      ],
      error: null,
    });
    await expect(store.recipients()).resolves.toEqual([
      { profileId: "a", email: "a@learn.example" },
    ]);
  });

  it("names the function and the code on an error, and nothing else", async () => {
    const { store } = client({ data: null, error: { code: "42501", message: "secret" } });
    await expect(store.rows(new Date())).rejects.toThrow("owner_digest_rows: 42501");
    await expect(store.recipients()).rejects.toThrow("owner_digest_recipients: 42501");
    const bare = client({ data: null, error: {} });
    await expect(bare.store.rows(new Date())).rejects.toThrow("owner_digest_rows: unknown");
  });
});
