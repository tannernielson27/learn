import { beforeEach, describe, expect, it, vi } from "vitest";

const redirect = vi.hoisted(() =>
  vi.fn((path: string): never => {
    throw new Error(`redirect:${path}`);
  }),
);
vi.mock("next/navigation", () => ({ redirect }));

// The signed-in person's own client: RLS (own row only) and the column grants stop a write to
// anyone else's row. The action names the session's user id and never reads an id from the form.
type Reply = { error: { code?: string } | null };
const reply = vi.hoisted(() => ({ current: { error: null } as Reply }));
const upsert = vi.fn<(row: Record<string, unknown>, options: unknown) => Promise<Reply>>(
  async () => reply.current,
);
const from = vi.fn<(table: string) => { upsert: typeof upsert }>(() => ({ upsert }));

const viewer = vi.hoisted(() => ({ current: { status: "signed_out" } as Record<string, unknown> }));
vi.mock("@/lib/classes/viewer", () => ({ readViewer: async () => viewer.current }));

const demo = vi.hoisted(() => ({ current: null as { email: string; password: string } | null }));
vi.mock("@/lib/auth/demoAccount", () => ({ readDemoAccount: () => demo.current }));

import { saveEmailPreferencesAction } from "./emailPreferencesActions";

const ME = "00000000-0000-4000-8000-0000000000a1";
const idle = { status: "idle" } as const;

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

function signedIn(email = "nurse@school.edu") {
  viewer.current = {
    status: "signed_in",
    userId: ME,
    email,
    role: "student",
    displayName: null,
    supabase: { from },
  };
}

const logged = vi.spyOn(console, "error").mockImplementation(() => {});

beforeEach(() => {
  vi.clearAllMocks();
  viewer.current = { status: "signed_out" };
  demo.current = null;
  reply.current = { error: null };
});

describe("saveEmailPreferencesAction (#707)", () => {
  it("sends a visitor to sign in", async () => {
    await expect(saveEmailPreferencesAction(idle, form({}))).rejects.toThrow(
      "redirect:/sign-in?next=%2Faccount",
    );
    expect(from).not.toHaveBeenCalled();
  });

  it("saves an unticked box as off, on the session's own row", async () => {
    signedIn();
    const result = await saveEmailPreferencesAction(
      idle,
      form({ profile_id: "00000000-0000-4000-8000-0000000000b2" }),
    );
    expect(result).toEqual({ status: "saved", on: [] });
    expect(from).toHaveBeenCalledWith("email_preferences");
    expect(upsert).toHaveBeenCalledWith(
      { profile_id: ME, assignment_reminders: false },
      { onConflict: "profile_id" },
    );
  });

  it("saves a ticked box as on", async () => {
    signedIn();
    const result = await saveEmailPreferencesAction(idle, form({ assignment_reminders: "on" }));
    expect(result).toEqual({ status: "saved", on: ["assignment_reminders"] });
    expect(upsert.mock.calls[0]![0]).toEqual({ profile_id: ME, assignment_reminders: true });
  });

  it("refuses the shared demo account", async () => {
    demo.current = { email: "demo@learn.test", password: "learn-demo-local" };
    signedIn("Demo@learn.test");
    const result = await saveEmailPreferencesAction(idle, form({}));
    expect(result).toEqual({
      status: "error",
      error: "The demo account is shared, so its email settings cannot be changed.",
    });
    expect(upsert).not.toHaveBeenCalled();
  });

  it("says it was not saved when the database refuses, and logs only the code", async () => {
    signedIn();
    reply.current = { error: { code: "42501" } };
    const result = await saveEmailPreferencesAction(idle, form({}));
    expect(result).toMatchObject({ status: "error" });
    expect(JSON.stringify(logged.mock.calls)).toContain("42501");
    expect(JSON.stringify(logged.mock.calls)).not.toContain("nurse@school.edu");
  });
});
