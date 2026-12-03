import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";
import {
  DEFAULT_EMAIL_PREFERENCES,
  readEmailPreferences,
  setEmailPreferenceAsService,
} from "./emailPreferences";

const ME = "00000000-0000-4000-8000-0000000000a1";

function readClient(reply: { data: unknown; error: { code?: string } | null }) {
  const chain = {
    select: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    maybeSingle: vi.fn(async () => reply),
  };
  const from = vi.fn(() => chain);
  return { client: { from } as unknown as SupabaseClient<Database>, chain, from };
}

describe("readEmailPreferences (#707)", () => {
  it("reads the person's own row", async () => {
    const { client, chain, from } = readClient({
      data: { assignment_reminders: false },
      error: null,
    });
    expect(await readEmailPreferences(client, ME)).toEqual({ assignment_reminders: false });
    expect(from).toHaveBeenCalledWith("email_preferences");
    expect(chain.eq).toHaveBeenCalledWith("profile_id", ME);
  });

  it("is every switch on when there is no row", async () => {
    const { client } = readClient({ data: null, error: null });
    expect(await readEmailPreferences(client, ME)).toEqual(DEFAULT_EMAIL_PREFERENCES);
    expect(DEFAULT_EMAIL_PREFERENCES).toEqual({ assignment_reminders: true });
  });

  it("throws with the code and nothing else", async () => {
    const { client } = readClient({ data: null, error: { code: "42501" } });
    await expect(readEmailPreferences(client, ME)).rejects.toThrow("email_preferences read: 42501");
  });
});

describe("setEmailPreferenceAsService (#707)", () => {
  it("calls set_email_preference", async () => {
    const rpc = vi.fn(async () => ({ data: null, error: null }));
    const service = { rpc } as unknown as SupabaseClient<Database>;
    await setEmailPreferenceAsService(service, ME, "assignment_reminders", false);
    expect(rpc).toHaveBeenCalledWith("set_email_preference", {
      p_profile_id: ME,
      p_category: "assignment_reminders",
      p_enabled: false,
    });
  });

  it("throws with the code when it fails", async () => {
    const rpc = vi.fn(async () => ({ data: null, error: {} }));
    const service = { rpc } as unknown as SupabaseClient<Database>;
    await expect(
      setEmailPreferenceAsService(service, ME, "assignment_reminders", false),
    ).rejects.toThrow("set_email_preference: unknown");
  });
});
