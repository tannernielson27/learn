import { beforeEach, describe, expect, it, vi } from "vitest";
import { OWN_PROFILE_COLUMNS } from "@/lib/auth/ownProfile";
import { PROFILE_COLUMNS, readAccountProfile, writeOwnProfile } from "./profileData";
import { EMPTY_PROFILE } from "./profileOptions";

const ME = "00000000-0000-4000-8000-0000000000a1";

type Reply = { data: unknown; error: { code?: string; status?: number } | null };

function readClient(reply: Reply) {
  const maybeSingle = vi.fn(async () => reply);
  const eq = vi.fn(() => ({ maybeSingle }));
  const select = vi.fn(() => ({ eq }));
  const from = vi.fn(() => ({ select }));
  return { client: { from } as never, from, select, eq };
}

function writeClient(reply: Reply) {
  const select = vi.fn(async () => reply);
  const eq = vi.fn(() => ({ select }));
  const update = vi.fn(() => ({ eq }));
  const from = vi.fn(() => ({ update }));
  return { client: { from } as never, from, update, eq, select };
}

const logged = vi.spyOn(console, "error").mockImplementation(() => {});
beforeEach(() => logged.mockClear());

describe("readAccountProfile", () => {
  it("reads the caller's own row, naming the columns", async () => {
    const row = {
      school_name: "Westfield",
      program_type: "adn",
      student_count: "under_25",
      time_zone: "America/Denver",
      profile_prompted_at: null,
    };
    const { client, from, select, eq } = readClient({ data: row, error: null });
    expect(await readAccountProfile(client, ME)).toEqual({
      schoolName: "Westfield",
      programType: "adn",
      studentCount: "under_25",
      timeZone: "America/Denver",
      promptedAt: null,
    });
    expect(from).toHaveBeenCalledWith("profiles");
    // The request's one own-profile read, which names these columns among the others.
    expect(select).toHaveBeenCalledWith(OWN_PROFILE_COLUMNS);
    expect(OWN_PROFILE_COLUMNS).toContain(PROFILE_COLUMNS);
    expect(eq).toHaveBeenCalledWith("id", ME);
  });

  it("reads no row as an empty profile", async () => {
    const { client } = readClient({ data: null, error: null });
    expect(await readAccountProfile(client, ME)).toEqual(EMPTY_PROFILE);
  });

  it("answers null when the read fails, as before the migration is applied", async () => {
    const { client } = readClient({ data: null, error: { code: "42703" } });
    expect(await readAccountProfile(client, ME)).toBeNull();
    expect(logged).toHaveBeenCalledWith("[account] the profile could not be read", {
      code: "42703",
    });
  });
});

describe("writeOwnProfile", () => {
  it("updates the caller's own row and says it saved", async () => {
    const { client, update, eq } = writeClient({ data: [{ id: ME }], error: null });
    expect(await writeOwnProfile(client, ME, { time_zone: "UTC" })).toBe(true);
    expect(update).toHaveBeenCalledWith({ time_zone: "UTC" });
    expect(eq).toHaveBeenCalledWith("id", ME);
  });

  it("says it did not save when the database refuses, logging no value", async () => {
    const { client } = writeClient({ data: null, error: { code: "23514", status: 400 } });
    expect(await writeOwnProfile(client, ME, { school_name: "Secret School" })).toBe(false);
    expect(logged).toHaveBeenCalledWith("[account] the profile was not saved", {
      status: 400,
      code: "23514",
      rows: 0,
    });
    expect(JSON.stringify(logged.mock.calls)).not.toContain("Secret School");
  });

  it("says it did not save when no row changed", async () => {
    const { client } = writeClient({ data: [], error: null });
    expect(await writeOwnProfile(client, ME, { time_zone: null })).toBe(false);
  });
});
