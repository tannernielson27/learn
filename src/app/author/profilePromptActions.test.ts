import { beforeEach, describe, expect, it, vi } from "vitest";
import { PROGRAM_TYPE_INVALID } from "@/lib/account/profile";

/** The one-time question after a teacher signs up (#703): school, program and time zone. */

vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));

type Reply = { data: { id: string }[] | null; error: { code?: string; status?: number } | null };
const reply = vi.hoisted(() => ({ current: null as unknown as Reply }));
const select = vi.fn<(columns: string) => Promise<Reply>>(async () => reply.current);
const eq = vi.fn<(column: string, value: string) => { select: typeof select }>(() => ({ select }));
const update = vi.fn<(values: Record<string, unknown>) => { eq: typeof eq }>(() => ({ eq }));
const from = vi.fn<(table: string) => { update: typeof update }>(() => ({ update }));

const ME = "00000000-0000-4000-8000-0000000000a1";
const AUTHOR = { supabase: { from }, orgId: "org-1", userId: ME, email: "ada@school.edu" };
const requireAuthor = vi.fn<(returnTo: string) => Promise<typeof AUTHOR>>(async () => AUTHOR);
vi.mock("@/lib/authoring/session", () => ({ requireAuthor }));

const demo = vi.hoisted(() => ({ current: null as { email: string; password: string } | null }));
vi.mock("@/lib/auth/demoAccount", () => ({ readDemoAccount: () => demo.current }));

const { answerProfilePrompt } = await import("./profilePromptActions");

const idle = { status: "idle" } as const;
const NOW = "2026-12-08T15:00:00.000Z";

function form(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

const logged = vi.spyOn(console, "error").mockImplementation(() => {});

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ now: new Date(NOW), toFake: ["Date"] });
  demo.current = null;
  reply.current = { data: [{ id: ME }], error: null };
});

describe("answerProfilePrompt", () => {
  it("saves the fields and stamps the question as asked, on the caller's own row", async () => {
    const result = await answerProfilePrompt(
      idle,
      form({
        intent: "save",
        schoolName: "Westfield",
        programType: "pn",
        studentCount: "under_25",
        timeZone: "America/Denver",
        id: "someone-else",
      }),
    );
    expect(result).toEqual({ status: "saved" });
    expect(requireAuthor).toHaveBeenCalledWith("/author");
    expect(from).toHaveBeenCalledWith("profiles");
    expect(update).toHaveBeenCalledWith({
      school_name: "Westfield",
      program_type: "pn",
      student_count: "under_25",
      time_zone: "America/Denver",
      profile_prompted_at: NOW,
    });
    expect(eq).toHaveBeenCalledTimes(1);
    expect(eq).toHaveBeenCalledWith("id", ME);
  });

  it("Skip stamps the question as asked and saves nothing typed", async () => {
    const result = await answerProfilePrompt(
      idle,
      form({ intent: "skip", schoolName: "Westfield", programType: "nonsense" }),
    );
    expect(result).toEqual({ status: "skipped" });
    expect(update).toHaveBeenCalledWith({ profile_prompted_at: NOW });
  });

  it("Skip still closes when the stamp fails: the worst case is being asked once more", async () => {
    reply.current = { data: null, error: { code: "08006" } };
    expect(await answerProfilePrompt(idle, form({ intent: "skip" }))).toEqual({
      status: "skipped",
    });
  });

  it("refuses a bad field without asking the database, and keeps the question open", async () => {
    expect(await answerProfilePrompt(idle, form({ intent: "save", programType: "msn" }))).toEqual({
      status: "error",
      field: "programType",
      error: PROGRAM_TYPE_INVALID,
    });
    expect(from).not.toHaveBeenCalled();
  });

  it("says so when the save fails, and logs nothing typed", async () => {
    reply.current = { data: null, error: { code: "42501", status: 403 } };
    expect(
      await answerProfilePrompt(idle, form({ intent: "save", schoolName: "Secret School" })),
    ).toMatchObject({ status: "error", field: null });
    expect(JSON.stringify(logged.mock.calls)).not.toContain("Secret School");
  });

  it("never saves fields on the shared demo account, though Skip still closes it", async () => {
    demo.current = { email: "ada@school.edu", password: "x" };
    expect(
      await answerProfilePrompt(idle, form({ intent: "save", schoolName: "Westfield" })),
    ).toMatchObject({ status: "error", field: null });
    expect(from).not.toHaveBeenCalled();
    expect(await answerProfilePrompt(idle, form({ intent: "skip" }))).toEqual({
      status: "skipped",
    });
  });

  it("is refused for anyone who is not a teacher, before the database is asked", async () => {
    requireAuthor.mockRejectedValueOnce(new Error("redirect:/welcome"));
    await expect(answerProfilePrompt(idle, form({ intent: "skip" }))).rejects.toThrow(
      "redirect:/welcome",
    );
    expect(from).not.toHaveBeenCalled();
  });
});
