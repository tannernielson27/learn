import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OwnerActionStore } from "@/lib/supabase/ownerActions";
import { OWNER_LIMIT_MESSAGES } from "./addLimit";
import {
  PERSON_ACTION_MESSAGES,
  clearAnswer,
  removeAnswer,
  roleAnswer,
  runPersonAction,
  type ActionPerson,
  type PersonActionDeps,
} from "./personActions";

const OWNER = "00000000-0000-4000-8000-000000000688";
const ADA: ActionPerson = {
  profileId: "00000000-0000-4000-8000-0000000006b1",
  email: "ada@school.edu",
  displayName: "Ada Lovelace",
  role: "instructor",
};

let store: { [K in keyof OwnerActionStore]: ReturnType<typeof vi.fn> };
let deps: PersonActionDeps & {
  [K in "takeLimit" | "readPerson" | "sendLink"]: ReturnType<typeof vi.fn>;
};
let order: string[];

beforeEach(() => {
  order = [];
  store = {
    history: vi.fn(),
    setRole: vi.fn(async () => "changed"),
    removeFromShared: vi.fn(async () => "removed"),
    clearSuppression: vi.fn(async () => "cleared"),
    recordAudit: vi.fn(async () => {
      order.push("audit");
    }),
  };
  deps = {
    takeLimit: vi.fn(async () => "ok" as const),
    readPerson: vi.fn(async () => ADA),
    store: () => store as unknown as OwnerActionStore,
    sendLink: vi.fn(async () => {
      order.push("send");
      return "sent" as const;
    }),
  };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("runPersonAction: the emails", () => {
  it("records the sign-in link first, then sends it, and says where it went", async () => {
    expect(await runPersonAction(OWNER, "sign_in_link", ADA.profileId, deps)).toEqual({
      status: "done",
      action: "sign_in_link",
      message: "A sign-in link is on its way to ada@school.edu.",
    });
    expect(store.recordAudit).toHaveBeenCalledWith({
      owner: OWNER,
      action: "owner_send_sign_in_link",
      subject: ADA.profileId,
    });
    expect(deps.sendLink).toHaveBeenCalledWith("sign_in", ADA);
    expect(order).toEqual(["audit", "send"]);
  });

  it("sends a password reset as its own audit action", async () => {
    expect((await runPersonAction(OWNER, "password_reset", ADA.profileId, deps)).message).toBe(
      "A password reset is on its way to ada@school.edu.",
    );
    expect(store.recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "owner_send_password_reset" }),
    );
    expect(deps.sendLink).toHaveBeenCalledWith("reset", ADA);
  });

  it("sends nothing when the audit row cannot be written", async () => {
    store.recordAudit.mockRejectedValue(new Error("record_audit_event: 42501"));
    expect(await runPersonAction(OWNER, "sign_in_link", ADA.profileId, deps)).toEqual({
      status: "error",
      action: "sign_in_link",
      message: PERSON_ACTION_MESSAGES.failed,
    });
    expect(deps.sendLink).not.toHaveBeenCalled();
  });

  it("says when the address is on the do-not-send list, or the email did not send", async () => {
    deps.sendLink.mockResolvedValueOnce("suppressed");
    expect((await runPersonAction(OWNER, "sign_in_link", ADA.profileId, deps)).message).toBe(
      "Nothing was sent: ada@school.edu is on the do-not-send list. Clear it first if the address has been fixed.",
    );
    deps.sendLink.mockResolvedValueOnce("failed");
    expect(await runPersonAction(OWNER, "password_reset", ADA.profileId, deps)).toEqual({
      status: "error",
      action: "password_reset",
      message: "The email did not send. Try again in a few minutes.",
    });
  });
});

describe("runPersonAction: the gate after the gate", () => {
  it("does nothing over the owner's rate limit, or when it cannot be counted", async () => {
    deps.takeLimit.mockResolvedValueOnce("rate_limited");
    expect((await runPersonAction(OWNER, "make_admin", ADA.profileId, deps)).message).toBe(
      OWNER_LIMIT_MESSAGES.rate_limited,
    );
    deps.takeLimit.mockResolvedValueOnce("unavailable");
    expect((await runPersonAction(OWNER, "sign_in_link", ADA.profileId, deps)).message).toBe(
      OWNER_LIMIT_MESSAGES.unavailable,
    );
    expect(deps.readPerson).not.toHaveBeenCalled();
    expect(store.setRole).not.toHaveBeenCalled();
    expect(deps.sendLink).not.toHaveBeenCalled();
  });

  it("answers not found for an account that is gone, and nothing for a read that fails", async () => {
    deps.readPerson.mockResolvedValueOnce(null);
    expect((await runPersonAction(OWNER, "make_admin", ADA.profileId, deps)).message).toBe(
      PERSON_ACTION_MESSAGES.notFound,
    );
    deps.readPerson.mockRejectedValueOnce(new Error("reading the person: 500"));
    expect((await runPersonAction(OWNER, "make_admin", ADA.profileId, deps)).message).toBe(
      PERSON_ACTION_MESSAGES.failed,
    );
    expect(store.setRole).not.toHaveBeenCalled();
  });

  it("answers a store that throws with a plain sentence, logging no address", async () => {
    store.removeFromShared.mockRejectedValue(
      new Error("owner_remove_from_shared_workspace: 40P01"),
    );
    const errors = vi.mocked(console.error);
    expect(await runPersonAction(OWNER, "remove_from_shared", ADA.profileId, deps)).toEqual({
      status: "error",
      action: "remove_from_shared",
      message: PERSON_ACTION_MESSAGES.failed,
    });
    expect(JSON.stringify(errors.mock.calls)).toContain("40P01");
    expect(JSON.stringify(errors.mock.calls)).not.toContain(ADA.email);
  });
});

describe("runPersonAction: the database actions", () => {
  it("makes a teacher an admin and an admin a teacher, by the person's name", async () => {
    expect((await runPersonAction(OWNER, "make_admin", ADA.profileId, deps)).message).toBe(
      "Ada Lovelace is now an admin.",
    );
    expect(store.setRole).toHaveBeenCalledWith(OWNER, ADA.profileId, "admin");
    expect((await runPersonAction(OWNER, "make_teacher", ADA.profileId, deps)).message).toBe(
      "Ada Lovelace is now a teacher.",
    );
    expect(store.setRole).toHaveBeenLastCalledWith(OWNER, ADA.profileId, "instructor");
    // The database writes the audit row for these; the app does not write a second.
    expect(store.recordAudit).not.toHaveBeenCalled();
  });

  it("removes from the shared workspace", async () => {
    expect(await runPersonAction(OWNER, "remove_from_shared", ADA.profileId, deps)).toEqual({
      status: "done",
      action: "remove_from_shared",
      message:
        "Ada Lovelace is out of the shared workspace. They have an empty workspace of their own now, and were signed out everywhere.",
    });
    expect(store.removeFromShared).toHaveBeenCalledWith(OWNER, ADA.profileId);
  });

  it("clears the account's own address, read by id", async () => {
    deps.readPerson.mockResolvedValueOnce({ ...ADA, displayName: null });
    expect((await runPersonAction(OWNER, "clear_do_not_send", ADA.profileId, deps)).message).toBe(
      "ada@school.edu is off the do-not-send list. LeaRN emails it again.",
    );
    expect(store.clearSuppression).toHaveBeenCalledWith(OWNER, ADA.email);
  });

  it("uses the address when there is no name", async () => {
    deps.readPerson.mockResolvedValueOnce({ ...ADA, displayName: "  " });
    expect((await runPersonAction(OWNER, "make_admin", ADA.profileId, deps)).message).toBe(
      "ada@school.edu is now an admin.",
    );
  });
});

describe("the answers", () => {
  it("says every role outcome in a sentence", () => {
    expect(roleAnswer("unchanged", "Ada", "admin")).toEqual({
      ok: true,
      message: "Ada is already an admin. Nothing changed.",
    });
    expect(roleAnswer("last_admin", "Ada", "instructor").message).toBe(
      "Ada is the only admin of their workspace, so they stay an admin. Make someone else an admin first.",
    );
    expect(roleAnswer("student", "Ada", "admin").message).toBe(
      "Ada is a student. A student's role is not changed here.",
    );
    expect(roleAnswer("not_found", "Ada", "admin").message).toBe(
      "Ada does not teach in a workspace. Nothing changed.",
    );
    expect(roleAnswer("not_owner", "Ada", "admin").message).toBe(PERSON_ACTION_MESSAGES.notOwner);
    expect(roleAnswer("invalid", "Ada", "admin").message).toBe(PERSON_ACTION_MESSAGES.failed);
  });

  it("says every removal outcome in a sentence", () => {
    expect(removeAnswer("not_shared", "Ada")).toEqual({
      ok: false,
      message: "Ada does not teach in the shared workspace. Nothing changed.",
    });
    expect(removeAnswer("is_admin", "Ada").message).toBe(
      "Ada is an admin of the shared workspace. Make them a teacher first, then remove them.",
    );
    expect(removeAnswer("student", "Ada").message).toBe("Ada is a student. Nothing changed.");
    expect(removeAnswer("not_owner", "Ada").message).toBe(PERSON_ACTION_MESSAGES.notOwner);
    expect(removeAnswer("not_found", "Ada").message).toBe(
      "Ada does not teach in a workspace. Nothing changed.",
    );
  });

  it("says every do-not-send outcome in a sentence", () => {
    expect(clearAnswer("not_suppressed", "a@b.c")).toEqual({
      ok: true,
      message: "a@b.c was not on the do-not-send list. Nothing changed.",
    });
    expect(clearAnswer("not_owner", "a@b.c").message).toBe(PERSON_ACTION_MESSAGES.notOwner);
    expect(clearAnswer("invalid", "a@b.c").message).toBe(
      "That address cannot be cleared. Nothing changed.",
    );
  });
});
