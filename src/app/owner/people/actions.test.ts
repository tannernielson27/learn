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
import { addPersonAction, sendInviteAgainAction } from "./actions";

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
