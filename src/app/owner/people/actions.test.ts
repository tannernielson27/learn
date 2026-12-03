import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  notFound: vi.fn(() => {
    throw new Error("NEXT_HTTP_ERROR_FALLBACK;404");
  }),
  redirect: vi.fn((to: string) => {
    throw new Error(`NEXT_REDIRECT ${to}`);
  }),
  revalidatePath: vi.fn(),
  getClaims: vi.fn(),
  rpc: vi.fn(),
  createUser: vi.fn(),
  deleteUser: vi.fn(),
  generateLink: vi.fn(),
  getUserById: vi.fn(),
  takeOwnerAdd: vi.fn(),
  sendLoggedEmail: vi.fn(),
  profileRow: vi.fn(),
  orgRow: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  notFound: mocks.notFound,
  redirect: mocks.redirect,
  unstable_rethrow: () => {},
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host: "learn.example", "x-forwarded-proto": "https" }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({ auth: { getClaims: mocks.getClaims } }),
}));
vi.mock("@/lib/supabase/service", () => ({
  createSupabaseServiceClient: () => ({
    rpc: mocks.rpc,
    from: (table: string) => ({
      select: () => ({
        eq: () => ({ maybeSingle: table === "orgs" ? mocks.orgRow : mocks.profileRow }),
      }),
    }),
    auth: {
      admin: {
        createUser: mocks.createUser,
        deleteUser: mocks.deleteUser,
        generateLink: mocks.generateLink,
        getUserById: mocks.getUserById,
      },
    },
  }),
}));
vi.mock("@/lib/owner/addLimit", async (original) => ({
  ...(await original<typeof import("@/lib/owner/addLimit")>()),
  takeOwnerAdd: mocks.takeOwnerAdd,
}));
vi.mock("@/lib/email/send", () => ({ sendLoggedEmail: mocks.sendLoggedEmail }));

import { ADD_PERSON_REFUSALS } from "@/lib/owner/addPerson";
import { ADD_PERSON_MESSAGES } from "@/lib/owner/addPersonForm";
import { RESEND_MESSAGES } from "@/lib/owner/addPersonState";
import { OWNER_LIMIT_MESSAGES } from "@/lib/owner/addLimit";
import { HISTORY_FAILED } from "@/lib/owner/personActionState";
import { PERSON_ACTION_MESSAGES } from "@/lib/owner/personActions";
import { FREE_ACCESS_MESSAGES } from "@/lib/owner/freeAccess";
import { FREE_ACCESS_FIELD_MESSAGES } from "@/lib/owner/freeAccessState";
import {
  addPersonAction,
  freeAccessAction,
  personAction,
  personHistoryAction,
  sendInviteAgainAction,
} from "./actions";

const OWNER = "00000000-0000-4000-8000-000000000687";
const PERSON = "00000000-0000-4000-8000-0000000006a1";
const IDLE = { status: "idle" } as const;

function signedIn(minutesAgo: number) {
  mocks.getClaims.mockResolvedValue({
    data: {
      claims: {
        sub: OWNER,
        email: "owner@learn.example",
        amr: [{ method: "password", timestamp: Math.floor(Date.now() / 1000) - minutesAgo * 60 }],
      },
    },
  });
}

/** The database's answers, by function. */
function database(answers: { owner?: boolean; outcome?: string } = {}) {
  const { owner = true, outcome = "added" } = answers;
  mocks.rpc.mockImplementation(async (fn: string) => {
    if (fn === "is_platform_owner") return { data: owner, error: null };
    if (fn === "owner_add_person") {
      return {
        data: [{ outcome, profile_id: outcome === "added" ? PERSON : PERSON, org_id: "org-1" }],
        error: null,
      };
    }
    return { data: null, error: { code: "42883" } };
  });
}

function form(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

const ADD = form({
  email: "Ada@School.edu",
  name: "Ada Lovelace",
  destination: "shared_workspace_teacher",
});

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.notFound.mockImplementation(() => {
    throw new Error("NEXT_HTTP_ERROR_FALLBACK;404");
  });
  mocks.redirect.mockImplementation((to: string) => {
    throw new Error(`NEXT_REDIRECT ${to}`);
  });
  signedIn(1);
  database();
  mocks.takeOwnerAdd.mockResolvedValue("ok");
  mocks.createUser.mockResolvedValue({ data: { user: { id: PERSON } }, error: null });
  mocks.deleteUser.mockResolvedValue({ error: null });
  mocks.generateLink.mockResolvedValue({
    data: { properties: { hashed_token: "hash" }, user: { id: PERSON } },
    error: null,
  });
  mocks.getUserById.mockResolvedValue({ data: { user: { email: "ada@school.edu" } }, error: null });
  mocks.sendLoggedEmail.mockResolvedValue({ status: "sent", logId: "l1", resendId: "re_1" });
  mocks.profileRow.mockResolvedValue({
    data: { role: "instructor", display_name: "Ada Lovelace" },
    error: null,
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("the owner gate on every action", () => {
  it("is not found for a signed-in teacher who is not an owner, and does nothing", async () => {
    database({ owner: false });
    await expect(addPersonAction(IDLE, ADD)).rejects.toThrow("404");
    await expect(sendInviteAgainAction(IDLE, form({ profile_id: PERSON }))).rejects.toThrow("404");
    expect(mocks.createUser).not.toHaveBeenCalled();
    expect(mocks.takeOwnerAdd).not.toHaveBeenCalled();
  });

  it("is not found for a visitor", async () => {
    mocks.getClaims.mockResolvedValue({ data: null });
    await expect(addPersonAction(IDLE, ADD)).rejects.toThrow("404");
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("sends an owner whose sign-in is older than 15 minutes to sign in again", async () => {
    signedIn(16);
    await expect(addPersonAction(IDLE, ADD)).rejects.toThrow("NEXT_REDIRECT /owner/sign-in-again");
    await expect(sendInviteAgainAction(IDLE, form({ profile_id: PERSON }))).rejects.toThrow(
      "NEXT_REDIRECT /owner/sign-in-again",
    );
    expect(mocks.createUser).not.toHaveBeenCalled();
    expect(mocks.sendLoggedEmail).not.toHaveBeenCalled();
  });
});

describe("addPersonAction", () => {
  it("adds and emails the person, as the verified owner", async () => {
    await expect(addPersonAction(IDLE, ADD)).resolves.toEqual({
      status: "added",
      profileId: PERSON,
      email: "ada@school.edu",
      destination: "shared_workspace_teacher",
      emailSent: true,
    });
    expect(mocks.takeOwnerAdd).toHaveBeenCalledWith(OWNER);
    expect(mocks.rpc).toHaveBeenCalledWith("owner_add_person", {
      p_owner: OWNER,
      p_email: "ada@school.edu",
      p_name: "Ada Lovelace",
      p_destination: "shared_workspace_teacher",
    });
    expect(mocks.sendLoggedEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "owner_invite",
        to: "ada@school.edu",
        profileId: PERSON,
        causedBy: OWNER,
      }),
    );
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/owner/people");
  });

  it("answers a field's problem before counting anything", async () => {
    await expect(
      addPersonAction(IDLE, form({ email: "nope", name: "A", destination: "own_workspace_free" })),
    ).resolves.toEqual({ status: "error", field: "email", message: ADD_PERSON_MESSAGES.email });
    expect(mocks.takeOwnerAdd).not.toHaveBeenCalled();
  });

  it("refuses past the owner's limit, and when the limiter cannot answer", async () => {
    mocks.takeOwnerAdd.mockResolvedValueOnce("rate_limited");
    await expect(addPersonAction(IDLE, ADD)).resolves.toEqual({
      status: "error",
      message: OWNER_LIMIT_MESSAGES.rate_limited,
    });
    mocks.takeOwnerAdd.mockResolvedValueOnce("unavailable");
    await expect(addPersonAction(IDLE, ADD)).resolves.toEqual({
      status: "error",
      message: OWNER_LIMIT_MESSAGES.unavailable,
    });
    expect(mocks.createUser).not.toHaveBeenCalled();
  });

  it.each(["student", "already_teaches", "already_added", "no_account", "invalid"] as const)(
    "answers %s with its sentence",
    async (outcome) => {
      mocks.createUser.mockResolvedValue({
        data: { user: null },
        error: { status: 422, code: "email_exists" },
      });
      database({ outcome });
      await expect(addPersonAction(IDLE, ADD)).resolves.toEqual({
        status: "error",
        message: ADD_PERSON_REFUSALS[outcome],
      });
      expect(mocks.sendLoggedEmail).not.toHaveBeenCalled();
      expect(mocks.deleteUser).not.toHaveBeenCalled();
    },
  );

  it("says the person was added but not emailed when the email fails", async () => {
    mocks.sendLoggedEmail.mockResolvedValue({
      status: "failed",
      logId: "l1",
      errorKind: "unavailable",
      retryable: true,
    });
    await expect(addPersonAction(IDLE, ADD)).resolves.toMatchObject({
      status: "added",
      profileId: PERSON,
      emailSent: false,
    });
    expect(mocks.deleteUser).not.toHaveBeenCalled();
  });

  it("asks for a reason for their own workspace and passes it on", async () => {
    await expect(
      addPersonAction(
        IDLE,
        form({ ...Object.fromEntries(ADD), destination: "own_workspace_free" }),
      ),
    ).resolves.toEqual({
      status: "error",
      field: "reason",
      message: ADD_PERSON_MESSAGES.reasonEmpty,
    });
    await addPersonAction(
      IDLE,
      form({ ...Object.fromEntries(ADD), destination: "own_workspace_free", reason: "Pilot" }),
    );
    expect(mocks.rpc).toHaveBeenCalledWith(
      "owner_add_person",
      expect.objectContaining({ p_destination: "own_workspace_free", p_reason: "Pilot" }),
    );
  });
});

describe("sendInviteAgainAction", () => {
  it("sends the invitation to the account's own address, read by its id", async () => {
    await expect(
      sendInviteAgainAction(
        IDLE,
        form({ profile_id: PERSON, destination: "own_workspace_free", email: "evil@x.y" }),
      ),
    ).resolves.toEqual({ status: "sent" });
    expect(mocks.getUserById).toHaveBeenCalledWith(PERSON);
    expect(mocks.takeOwnerAdd).toHaveBeenCalledWith(OWNER);
    expect(mocks.sendLoggedEmail).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "owner_invite", to: "ada@school.edu", causedBy: OWNER }),
    );
    expect(mocks.sendLoggedEmail.mock.calls[0]![0].text).toContain("workspace of your own");
  });

  it("answers not found for an id that is not one, or an account with no address", async () => {
    await expect(sendInviteAgainAction(IDLE, form({ profile_id: "x" }))).resolves.toEqual({
      status: "error",
      message: RESEND_MESSAGES.notFound,
    });
    mocks.getUserById.mockResolvedValueOnce({ data: { user: null }, error: { status: 404 } });
    await expect(sendInviteAgainAction(IDLE, form({ profile_id: PERSON }))).resolves.toEqual({
      status: "error",
      message: RESEND_MESSAGES.notFound,
    });
    mocks.getUserById.mockRejectedValueOnce(new Error("down"));
    await expect(sendInviteAgainAction(IDLE, form({ profile_id: PERSON }))).resolves.toEqual({
      status: "error",
      message: RESEND_MESSAGES.notFound,
    });
    expect(mocks.sendLoggedEmail).not.toHaveBeenCalled();
  });

  it("answers failed when the email does not go again, and refuses past the limit", async () => {
    mocks.sendLoggedEmail.mockResolvedValueOnce({ status: "suppressed", logId: "l2" });
    await expect(sendInviteAgainAction(IDLE, form({ profile_id: PERSON }))).resolves.toEqual({
      status: "error",
      message: RESEND_MESSAGES.failed,
    });
    mocks.takeOwnerAdd.mockResolvedValueOnce("rate_limited");
    await expect(sendInviteAgainAction(IDLE, form({ profile_id: PERSON }))).resolves.toEqual({
      status: "error",
      message: OWNER_LIMIT_MESSAGES.rate_limited,
    });
  });
});

// ---------------------------------------------------------------------------
// #688: the per-person actions and the History
// ---------------------------------------------------------------------------

/** The database's answers for the per-person actions, by function. */
function actionDatabase(answers: Record<string, unknown> = {}) {
  mocks.rpc.mockImplementation(async (fn: string) => {
    if (fn === "is_platform_owner") return { data: answers.owner ?? true, error: null };
    if (fn in answers) return answers[fn] as { data: unknown; error: unknown };
    if (fn === "record_audit_event") return { data: 1, error: null };
    if (fn === "owner_set_role") return { data: "changed", error: null };
    if (fn === "owner_remove_from_shared_workspace") {
      return { data: [{ outcome: "removed", org_id: "org-new" }], error: null };
    }
    if (fn === "owner_clear_suppression") return { data: "cleared", error: null };
    if (fn === "owner_person_history") return { data: [], error: null };
    return { data: null, error: { code: "42883" } };
  });
}

function act(action: string, extra: Record<string, string> = {}) {
  return personAction(IDLE, form({ action, profile_id: PERSON, ...extra }));
}

function calls(fn: string) {
  return mocks.rpc.mock.calls.filter(([name]) => name === fn);
}

describe("personAction: the gate", () => {
  beforeEach(() => actionDatabase());

  it("is not found for a teacher who is not an owner, and does nothing", async () => {
    actionDatabase({ owner: false });
    await expect(act("make_admin")).rejects.toThrow("404");
    expect(mocks.takeOwnerAdd).not.toHaveBeenCalled();
    expect(calls("owner_set_role")).toEqual([]);
  });

  it.each(["sign_in_link", "password_reset", "make_admin", "remove_from_shared", "resend_invite"])(
    "sends an owner whose sign-in is older than 15 minutes to sign in again (%s)",
    async (action) => {
      signedIn(16);
      await expect(act(action)).rejects.toThrow("NEXT_REDIRECT /owner/sign-in-again");
      expect(mocks.takeOwnerAdd).not.toHaveBeenCalled();
      expect(mocks.sendLoggedEmail).not.toHaveBeenCalled();
      expect(calls("record_audit_event")).toEqual([]);
    },
  );

  it("does nothing over the owner's rate limit", async () => {
    mocks.takeOwnerAdd.mockResolvedValue("rate_limited");
    expect(await act("remove_from_shared")).toEqual({
      status: "error",
      action: "remove_from_shared",
      message: OWNER_LIMIT_MESSAGES.rate_limited,
    });
    expect(await act("resend_invite")).toMatchObject({
      status: "error",
      message: OWNER_LIMIT_MESSAGES.rate_limited,
    });
    expect(calls("owner_remove_from_shared_workspace")).toEqual([]);
    expect(mocks.generateLink).not.toHaveBeenCalled();
    expect(mocks.sendLoggedEmail).not.toHaveBeenCalled();
  });

  it("refuses an unknown action or an id that is not one before anything else", async () => {
    expect(await act("drop_tables")).toEqual({
      status: "error",
      action: "sign_in_link",
      message: PERSON_ACTION_MESSAGES.failed,
    });
    expect(await personAction(IDLE, form({ action: "make_admin", profile_id: "nope" }))).toEqual({
      status: "error",
      action: "make_admin",
      message: PERSON_ACTION_MESSAGES.notFound,
    });
    expect(mocks.takeOwnerAdd).not.toHaveBeenCalled();
  });
});

describe("personAction: each action", () => {
  beforeEach(() => actionDatabase());

  it("sends a sign-in link, audited as the verified owner, kind sign_in", async () => {
    expect(await act("sign_in_link")).toEqual({
      status: "done",
      action: "sign_in_link",
      message: "A sign-in link is on its way to ada@school.edu.",
    });
    expect(calls("record_audit_event")).toEqual([
      [
        "record_audit_event",
        {
          p_actor: OWNER,
          p_actor_kind: "owner",
          p_action: "owner_send_sign_in_link",
          p_subject_profile: PERSON,
          p_detail: {},
        },
      ],
    ]);
    expect(mocks.sendLoggedEmail).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "sign_in", to: "ada@school.edu", causedBy: OWNER }),
    );
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/owner/people");
  });

  it("sends a password reset, kind reset, to the password page", async () => {
    expect((await act("password_reset")).message).toBe(
      "A password reset is on its way to ada@school.edu.",
    );
    const email = mocks.sendLoggedEmail.mock.calls[0]![0] as { kind: string; text: string };
    expect(email.kind).toBe("reset");
    expect(email.text).toContain("next=%2Faccount%2Fpassword%3Fnext%3D%252Fauthor");
    expect(calls("record_audit_event")[0]![1]).toMatchObject({
      p_action: "owner_send_password_reset",
    });
  });

  it("sends nothing when the audit row cannot be written", async () => {
    actionDatabase({ record_audit_event: { data: null, error: { code: "42501" } } });
    expect((await act("sign_in_link")).message).toBe(PERSON_ACTION_MESSAGES.failed);
    expect((await act("resend_invite")).message).toBe(PERSON_ACTION_MESSAGES.failed);
    expect(mocks.generateLink).not.toHaveBeenCalled();
    expect(mocks.sendLoggedEmail).not.toHaveBeenCalled();
  });

  it("resends the invitation through Send again, audited with its destination", async () => {
    expect(await act("resend_invite", { destination: "own_workspace_free" })).toEqual({
      status: "done",
      action: "resend_invite",
      message: "The invitation is on its way again.",
    });
    expect(calls("record_audit_event")[0]![1]).toMatchObject({
      p_action: "owner_resend_invite",
      p_detail: { destination: "own_workspace_free" },
    });
    expect(mocks.sendLoggedEmail).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "owner_invite", profileId: PERSON }),
    );
    expect(mocks.takeOwnerAdd).toHaveBeenCalledOnce();
  });

  it("says so when the invitation does not send", async () => {
    mocks.sendLoggedEmail.mockResolvedValue({
      status: "failed",
      logId: "l1",
      errorKind: "server",
      retryable: true,
    });
    expect(await act("resend_invite")).toEqual({
      status: "error",
      action: "resend_invite",
      message: RESEND_MESSAGES.failed,
    });
  });

  it("changes a role as the verified owner", async () => {
    expect((await act("make_admin")).message).toBe("Ada Lovelace is now an admin.");
    expect(calls("owner_set_role")).toEqual([
      ["owner_set_role", { p_owner: OWNER, p_profile: PERSON, p_role: "admin" }],
    ]);
    actionDatabase({ owner_set_role: { data: "last_admin", error: null } });
    expect((await act("make_teacher")).message).toBe(
      "Ada Lovelace is the only admin of their workspace, so they stay an admin. Make someone else an admin first.",
    );
  });

  it("removes from the shared workspace", async () => {
    expect((await act("remove_from_shared")).status).toBe("done");
    expect(calls("owner_remove_from_shared_workspace")).toEqual([
      ["owner_remove_from_shared_workspace", { p_owner: OWNER, p_profile: PERSON }],
    ]);
  });

  it("clears the account's own address, never one from the form", async () => {
    expect((await act("clear_do_not_send", { email: "someone-else@example.com" })).message).toBe(
      "ada@school.edu is off the do-not-send list. LeaRN emails it again.",
    );
    expect(calls("owner_clear_suppression")).toEqual([
      ["owner_clear_suppression", { p_owner: OWNER, p_email: "ada@school.edu" }],
    ]);
  });

  it("answers not found for an account Auth no longer has", async () => {
    mocks.getUserById.mockResolvedValue({ data: { user: null }, error: null });
    expect((await act("make_admin")).message).toBe(PERSON_ACTION_MESSAGES.notFound);
  });

  it("answers nothing done when the person cannot be read", async () => {
    mocks.profileRow.mockResolvedValue({ data: null, error: { code: "57014" } });
    expect((await act("make_admin")).message).toBe(PERSON_ACTION_MESSAGES.failed);
    mocks.profileRow.mockResolvedValue({
      data: { role: "weird", display_name: null },
      error: null,
    });
    expect((await act("make_admin")).message).toBe("ada@school.edu is now an admin.");
  });
});

describe("personHistoryAction", () => {
  beforeEach(() => actionDatabase());

  it("is not found for anyone who is not an owner", async () => {
    actionDatabase({ owner: false });
    await expect(personHistoryAction(PERSON)).rejects.toThrow("404");
    expect(calls("owner_person_history")).toEqual([]);
  });

  it("needs no recent sign-in: reading is not an action", async () => {
    signedIn(120);
    actionDatabase({
      owner_person_history: {
        data: [
          {
            source: "audit",
            at: "2026-12-03T10:00:00Z",
            action: "owner_set_role",
            status: null,
            actor_profile_id: OWNER,
            actor_kind: "owner",
            detail: { from_role: "instructor", to_role: "admin" },
          },
        ],
        error: null,
      },
    });
    expect(await personHistoryAction(PERSON)).toEqual({
      status: "loaded",
      entries: [
        { at: "2026-12-03T10:00:00Z", text: "Role changed from Teacher to Admin by the owner." },
      ],
    });
    expect(calls("owner_person_history")).toEqual([
      ["owner_person_history", { p_owner: OWNER, p_profile: PERSON }],
    ]);
  });

  it("answers a sentence when it cannot read, or the id is not one", async () => {
    actionDatabase({ owner_person_history: { data: null, error: { code: "42501" } } });
    expect(await personHistoryAction(PERSON)).toEqual({ status: "error", message: HISTORY_FAILED });
    expect(await personHistoryAction("nope")).toEqual({ status: "error", message: HISTORY_FAILED });
  });
});

describe("freeAccessAction", () => {
  const ORG = "00000000-0000-4000-8000-0000000006f1";
  const GRANT = "00000000-0000-4000-8000-0000000006c1";
  const GIVE = {
    action: "give_access",
    profile_id: PERSON,
    kind: "beta",
    reason: "Spring pilot",
    ends_on: "2031-03-31",
  };

  /** The database's answers for the free access functions. */
  function grants(answers: Record<string, unknown> = {}) {
    mocks.rpc.mockImplementation(async (fn: string) => {
      if (fn === "is_platform_owner") return { data: true, error: null };
      if (fn in answers) return { data: answers[fn], error: null };
      return { data: null, error: { code: "42883" } };
    });
  }

  beforeEach(() => {
    mocks.profileRow.mockResolvedValue({
      data: { role: "instructor", display_name: "Ada Lovelace", org_id: ORG },
      error: null,
    });
    mocks.orgRow.mockResolvedValue({ data: { name: "Ward 4", founder_id: PERSON }, error: null });
    grants({
      owner_give_access: [
        { outcome: "granted", grant_id: GRANT, expires_at: "2031-04-01T06:00:00Z" },
      ],
    });
  });

  it("is not found for someone who is not an owner, and does nothing", async () => {
    database({ owner: false });
    await expect(freeAccessAction(IDLE, form(GIVE))).rejects.toThrow("NEXT_HTTP_ERROR_FALLBACK");
    expect(mocks.takeOwnerAdd).not.toHaveBeenCalled();
  });

  it("sends an owner who signed in more than 15 minutes ago to sign in again", async () => {
    signedIn(16);
    await expect(freeAccessAction(IDLE, form(GIVE))).rejects.toThrow(
      "NEXT_REDIRECT /owner/sign-in-again",
    );
    expect(mocks.rpc).not.toHaveBeenCalledWith("owner_give_access", expect.anything());
    expect(mocks.sendLoggedEmail).not.toHaveBeenCalled();
  });

  it("gives free access to the founder's workspace, by ids read on the server, and emails them", async () => {
    const answer = await freeAccessAction(IDLE, form({ ...GIVE, org_id: "forged" }));
    expect(answer).toEqual({
      status: "done",
      action: "give_access",
      message:
        "Ward 4 has beta access through 31 March 2031. An email is on its way to ada@school.edu.",
    });
    expect(mocks.rpc).toHaveBeenCalledWith("owner_give_access", {
      p_owner: OWNER,
      p_org: ORG,
      p_kind: "beta",
      p_reason: "Spring pilot",
      p_ends: "2031-03-31",
    });
    expect(mocks.sendLoggedEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "access_granted",
        to: "ada@school.edu",
        profileId: PERSON,
        causedBy: OWNER,
        subject: "Your LeaRN workspace has free access",
      }),
    );
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/owner/people");
  });

  it("still grants when the email fails, and says so", async () => {
    mocks.sendLoggedEmail.mockResolvedValue({
      status: "failed",
      logId: "l1",
      errorKind: "unavailable",
      retryable: true,
    });
    const answer = await freeAccessAction(IDLE, form(GIVE));
    expect(answer).toMatchObject({ status: "done" });
    expect(answer.message).toContain("did not send; the change stands.");
    expect(mocks.rpc).toHaveBeenCalledWith("owner_give_access", expect.anything());
  });

  it("stops at the owner's rate limit, before the database", async () => {
    mocks.takeOwnerAdd.mockResolvedValue("rate_limited");
    expect(await freeAccessAction(IDLE, form(GIVE))).toEqual({
      status: "error",
      action: "give_access",
      message: OWNER_LIMIT_MESSAGES.rate_limited,
    });
    expect(mocks.rpc).not.toHaveBeenCalledWith("owner_give_access", expect.anything());
  });

  it("answers a bad form field by field, without spending the limit", async () => {
    expect(await freeAccessAction(IDLE, form({ ...GIVE, kind: "exempt" }))).toEqual({
      status: "error",
      action: "give_access",
      message: FREE_ACCESS_FIELD_MESSAGES.kind,
      field: "kind",
    });
    expect(mocks.takeOwnerAdd).not.toHaveBeenCalled();
  });

  it("refuses a row whose person did not start the workspace", async () => {
    mocks.orgRow.mockResolvedValue({
      data: { name: "Ward 4", founder_id: "someone" },
      error: null,
    });
    const answer = await freeAccessAction(IDLE, form(GIVE));
    expect(answer).toMatchObject({ status: "error" });
    expect(mocks.rpc).not.toHaveBeenCalledWith("owner_give_access", expect.anything());
  });

  it("answers nothing was done when the workspace cannot be read", async () => {
    mocks.orgRow.mockResolvedValue({ data: null, error: { code: "57014" } });
    expect(await freeAccessAction(IDLE, form(GIVE))).toMatchObject({
      status: "error",
      message: FREE_ACCESS_MESSAGES.failed,
    });
  });

  it("gives a Program trial by the founder's address", async () => {
    grants({
      owner_give_program: [
        { outcome: "granted", grant_id: GRANT, expires_at: "2027-01-02T07:00:00Z" },
      ],
    });
    const answer = await freeAccessAction(
      IDLE,
      form({ action: "give_program", profile_id: PERSON, kind: "program_trial", band: "S" }),
    );
    expect(answer).toMatchObject({ status: "done", action: "give_program" });
    expect(mocks.rpc).toHaveBeenCalledWith("owner_give_program", {
      p_owner: OWNER,
      p_founder_email: "ada@school.edu",
      p_kind: "program_trial",
      p_band: "S",
    });
  });

  it("extends a Program", async () => {
    grants({ owner_extend_program: [{ outcome: "extended", expires_at: "2032-09-01T06:00:00Z" }] });
    expect(
      await freeAccessAction(
        IDLE,
        form({ action: "extend_program", profile_id: PERSON, ends_on: "2032-08-31" }),
      ),
    ).toMatchObject({ status: "done", action: "extend_program" });
  });

  it("revokes by grant id and emails only when Tell them is ticked", async () => {
    grants({
      owner_revoke_access: [
        { outcome: "revoked", org_id: ORG, kind: "beta", founder_profile_id: PERSON },
      ],
    });
    expect(await freeAccessAction(IDLE, form({ action: "revoke", grant_id: GRANT }))).toEqual({
      status: "done",
      action: "revoke",
      message: "Ward 4's free access is revoked. No email was sent.",
    });
    expect(mocks.sendLoggedEmail).not.toHaveBeenCalled();

    await freeAccessAction(IDLE, form({ action: "revoke", grant_id: GRANT, tell_them: "on" }));
    expect(mocks.sendLoggedEmail).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "access_revoked", to: "ada@school.edu" }),
    );
  });
});
