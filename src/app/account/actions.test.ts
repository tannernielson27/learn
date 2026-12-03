import { beforeEach, describe, expect, it, vi } from "vitest";
import { ACCOUNT_NAME_EMPTY, ACCOUNT_NAME_TOO_LONG } from "@/lib/auth/displayName";

const redirect = vi.hoisted(() =>
  vi.fn((path: string): never => {
    throw new Error(`redirect:${path}`);
  }),
);
vi.mock("next/navigation", () => ({ redirect }));

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/cache", () => ({ refresh }));

// The signed-in person's own cookie client: RLS ("users rename themselves") and the column grant
// (`update (display_name)`) are what stop a write to anyone else's row. The action adds its own
// filter on the session's user id and never reads an id from the form.
type Reply = { data: { id: string }[] | null; error: { code?: string; status?: number } | null };
const reply = vi.hoisted(() => ({ current: null as unknown as Reply }));
const select = vi.fn<(columns: string) => Promise<Reply>>(async () => reply.current);
const eq = vi.fn<(column: string, value: string) => { select: typeof select }>(() => ({ select }));
const update = vi.fn<(values: Record<string, unknown>) => { eq: typeof eq }>(() => ({ eq }));
const from = vi.fn<(table: string) => { update: typeof update }>(() => ({ update }));

// #709: leaving goes through `leave_class`, which deletes auth.uid()'s own row only.
type RpcReply = { data: unknown; error: { code?: string } | null };
const rpcReply = vi.hoisted(() => ({ current: null as unknown as RpcReply }));
const rpc = vi.fn<(fn: string, args: Record<string, unknown>) => Promise<RpcReply>>(
  async () => rpcReply.current,
);

const viewer = vi.hoisted(() => ({ current: { status: "signed_out" } as Record<string, unknown> }));
vi.mock("@/lib/classes/viewer", () => ({ readViewer: async () => viewer.current }));

const demo = vi.hoisted(() => ({ current: null as { email: string; password: string } | null }));
vi.mock("@/lib/auth/demoAccount", () => ({ readDemoAccount: () => demo.current }));

import { leaveClassAction, saveDisplayName, saveProfile } from "./actions";
import { SCHOOL_NAME_TOO_LONG, TIME_ZONE_INVALID } from "@/lib/account/profile";
import { LEAVE_CLASS_DEMO, LEAVE_CLASS_FAILED } from "@/lib/classes/yourClasses";

const ME = "00000000-0000-4000-8000-0000000000a1";
const SOMEONE_ELSE = "00000000-0000-4000-8000-0000000000b2";
const idle = { status: "idle" } as const;

function form(displayName: string, extra: Record<string, string> = {}): FormData {
  const data = new FormData();
  data.set("displayName", displayName);
  for (const [key, value] of Object.entries(extra)) data.set(key, value);
  return data;
}

function signedIn(email = "nurse@school.edu", role: string | null = "student") {
  viewer.current = {
    status: "signed_in",
    userId: ME,
    email,
    role,
    displayName: null,
    supabase: { from, rpc },
  };
}

const logged = vi.spyOn(console, "error").mockImplementation(() => {});

beforeEach(() => {
  vi.clearAllMocks();
  viewer.current = { status: "signed_out" };
  demo.current = null;
  reply.current = { data: [{ id: ME }], error: null };
  rpcReply.current = { data: "left", error: null };
});

describe("saveDisplayName", () => {
  it("saves the cleaned name on the signed-in person's own row, and refreshes the page", async () => {
    signedIn();
    expect(await saveDisplayName(idle, form("  Ana   Reyes "))).toEqual({
      status: "saved",
      name: "Ana Reyes",
    });
    expect(from).toHaveBeenCalledWith("profiles");
    expect(update).toHaveBeenCalledWith({ display_name: "Ana Reyes" });
    expect(eq).toHaveBeenCalledWith("id", ME);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("changes only the caller's own name, whatever id the form carries", async () => {
    signedIn();
    await saveDisplayName(idle, form("Ana", { id: SOMEONE_ELSE, userId: SOMEONE_ELSE }));
    expect(eq).toHaveBeenCalledTimes(1);
    expect(eq).toHaveBeenCalledWith("id", ME);
    expect(JSON.stringify(update.mock.calls)).not.toContain(SOMEONE_ELSE);
  });

  it("sends a signed-out call to sign in, and writes nothing", async () => {
    await expect(saveDisplayName(idle, form("Ana"))).rejects.toThrow(
      "redirect:/sign-in?next=%2Faccount",
    );
    expect(from).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("refuses an empty or over-long name without asking the database", async () => {
    signedIn();
    expect(await saveDisplayName(idle, form("   "))).toEqual({
      status: "error",
      error: ACCOUNT_NAME_EMPTY,
    });
    expect(await saveDisplayName(idle, new FormData())).toEqual({
      status: "error",
      error: ACCOUNT_NAME_EMPTY,
    });
    expect(await saveDisplayName(idle, form("x".repeat(81)))).toEqual({
      status: "error",
      error: ACCOUNT_NAME_TOO_LONG,
    });
    expect(from).not.toHaveBeenCalled();
  });

  it("never renames the shared demo account", async () => {
    demo.current = { email: "demo@learn.test", password: "learn-demo-local" };
    signedIn("Demo@learn.test");
    expect(await saveDisplayName(idle, form("Ana"))).toMatchObject({ status: "error" });
    expect(from).not.toHaveBeenCalled();
  });

  it("says so when the database refuses or no row was changed, and logs no name", async () => {
    signedIn();
    reply.current = { data: null, error: { code: "42501", status: 403 } };
    expect(await saveDisplayName(idle, form("Ana Reyes"))).toMatchObject({ status: "error" });
    // RLS hides a row it will not let you change: an update that touched nothing is a refusal.
    reply.current = { data: [], error: null };
    expect(await saveDisplayName(idle, form("Ana Reyes"))).toMatchObject({ status: "error" });
    expect(refresh).not.toHaveBeenCalled();
    expect(logged).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(logged.mock.calls)).not.toContain("Ana Reyes");
  });
});

describe("saveProfile (#703)", () => {
  function profileForm(values: Record<string, string>): FormData {
    const data = new FormData();
    for (const [key, value] of Object.entries(values)) data.set(key, value);
    return data;
  }

  function signedInAs(role: string | null) {
    signedIn();
    viewer.current = { ...viewer.current, role };
  }

  it("saves a teacher's school, program type, student count and time zone on their own row", async () => {
    signedInAs("instructor");
    const result = await saveProfile(
      idle,
      profileForm({
        schoolName: " Westfield  College ",
        programType: "adn",
        studentCount: "100_to_250",
        timeZone: "America/Chicago",
        id: SOMEONE_ELSE,
      }),
    );
    expect(result).toEqual({ status: "saved" });
    expect(from).toHaveBeenCalledWith("profiles");
    expect(update).toHaveBeenCalledWith({
      school_name: "Westfield College",
      program_type: "adn",
      student_count: "100_to_250",
      time_zone: "America/Chicago",
    });
    expect(eq).toHaveBeenCalledTimes(1);
    expect(eq).toHaveBeenCalledWith("id", ME);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("saves only the time zone for a student, whatever school fields the form carries", async () => {
    signedInAs("student");
    await saveProfile(
      idle,
      profileForm({ timeZone: "Europe/London", schoolName: "Sneaky", programType: "bsn" }),
    );
    expect(update).toHaveBeenCalledWith({ time_zone: "Europe/London" });
  });

  it("treats an account with no role yet as a student", async () => {
    signedInAs(null);
    await saveProfile(idle, profileForm({ timeZone: "", schoolName: "Sneaky" }));
    expect(update).toHaveBeenCalledWith({ time_zone: null });
  });

  it("refuses a bad field without asking the database, naming the field", async () => {
    signedInAs("instructor");
    expect(await saveProfile(idle, profileForm({ schoolName: "a".repeat(121) }))).toEqual({
      status: "error",
      field: "schoolName",
      error: SCHOOL_NAME_TOO_LONG,
    });
    expect(await saveProfile(idle, profileForm({ timeZone: "Mars/Base" }))).toEqual({
      status: "error",
      field: "timeZone",
      error: TIME_ZONE_INVALID,
    });
    expect(from).not.toHaveBeenCalled();
  });

  it("sends a signed-out call to sign in, and writes nothing", async () => {
    await expect(saveProfile(idle, profileForm({}))).rejects.toThrow(
      "redirect:/sign-in?next=%2Faccount",
    );
    expect(from).not.toHaveBeenCalled();
  });

  it("never changes the shared demo account", async () => {
    demo.current = { email: "demo@learn.test", password: "learn-demo-local" };
    signedIn("demo@learn.test");
    expect(await saveProfile(idle, profileForm({ timeZone: "UTC" }))).toMatchObject({
      status: "error",
      field: null,
    });
    expect(from).not.toHaveBeenCalled();
  });

  it("says so when the database refuses, and logs nothing typed", async () => {
    signedInAs("instructor");
    reply.current = { data: null, error: { code: "23514", status: 400 } };
    expect(
      await saveProfile(idle, profileForm({ schoolName: "Secret School", timeZone: "UTC" })),
    ).toMatchObject({ status: "error", field: null });
    expect(refresh).not.toHaveBeenCalled();
    expect(JSON.stringify(logged.mock.calls)).not.toContain("Secret School");
  });
});

describe("leaveClassAction (#709)", () => {
  const CLASS = "00000000-0000-4000-8000-0000000000c1";

  it("leaves the class as the caller and refreshes the page", async () => {
    signedIn();
    expect(await leaveClassAction(CLASS)).toEqual({ ok: true });
    expect(rpc).toHaveBeenCalledWith("leave_class", { p_class_id: CLASS });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("sends only the class: whose membership goes is the database's auth.uid()", async () => {
    signedIn();
    await leaveClassAction(CLASS);
    expect(JSON.stringify(rpc.mock.calls)).not.toContain(ME);
  });

  it("counts a class the caller is no longer in as left", async () => {
    signedIn();
    rpcReply.current = { data: "not_member", error: null };
    expect(await leaveClassAction(CLASS)).toEqual({ ok: true });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("says so when the database cannot answer, and logs no class name", async () => {
    signedIn();
    rpcReply.current = { data: null, error: { code: "PGRST202" } };
    expect(await leaveClassAction(CLASS)).toEqual({ ok: false, message: LEAVE_CLASS_FAILED });
    expect(refresh).not.toHaveBeenCalled();
    expect(logged).toHaveBeenCalledTimes(1);
  });

  it("sends a signed-out call to sign in, and leaves nothing", async () => {
    await expect(leaveClassAction(CLASS)).rejects.toThrow("redirect:/sign-in?next=%2Faccount");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("never takes the shared demo account out of a class", async () => {
    demo.current = { email: "demo@learn.test", password: "learn-demo-local" };
    signedIn("Demo@learn.test");
    expect(await leaveClassAction(CLASS)).toEqual({ ok: false, message: LEAVE_CLASS_DEMO });
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each(["instructor", "admin", null])("asks nothing of the database for a %s", async (role) => {
    signedIn("teacher@school.edu", role);
    expect(await leaveClassAction(CLASS)).toEqual({ ok: false, message: LEAVE_CLASS_FAILED });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("refuses a class id that is not one without asking the database", async () => {
    signedIn();
    expect(await leaveClassAction("NUR 310")).toEqual({ ok: false, message: LEAVE_CLASS_FAILED });
    expect(rpc).not.toHaveBeenCalled();
  });
});
