import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AddPersonOutcome } from "@/lib/supabase/owner";
import { ADD_PERSON_REFUSALS, addPerson, type AddPersonDeps } from "./addPerson";
import type { AddPersonInput } from "./addPersonForm";

const OWNER = "00000000-0000-4000-8000-000000000687";
const NEW_ID = "00000000-0000-4000-8000-0000000006a1";
const INPUT: AddPersonInput = {
  email: "ada@school.edu",
  name: "Ada Lovelace",
  destination: "shared_workspace_teacher",
  reason: null,
};

function deps(
  options: {
    exists?: boolean;
    outcome?: AddPersonOutcome;
    emailSent?: boolean;
  } = {},
): AddPersonDeps & { [K in keyof AddPersonDeps]: ReturnType<typeof vi.fn> } {
  const { exists = false, outcome = "added", emailSent = true } = options;
  return {
    createUser: vi.fn(async () =>
      exists
        ? { data: { user: null }, error: { status: 422, code: "email_exists" } }
        : { data: { user: { id: NEW_ID } }, error: null },
    ),
    deleteUser: vi.fn(async () => ({ error: null })),
    addPerson: vi.fn(async () => ({
      outcome,
      profileId: outcome === "not_owner" || outcome === "invalid" ? null : NEW_ID,
      orgId: outcome === "added" ? "org-1" : null,
    })),
    sendInvite: vi.fn(async () => emailSent),
  };
}

let errors: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  errors = vi.spyOn(console, "error").mockImplementation(() => {});
  return () => errors.mockRestore();
});

describe("addPerson", () => {
  it("makes the account confirmed, marked unconfirmed for the app, adds it and emails it", async () => {
    const d = deps();
    await expect(addPerson(OWNER, INPUT, d)).resolves.toEqual({
      status: "added",
      profileId: NEW_ID,
      email: INPUT.email,
      destination: "shared_workspace_teacher",
      emailSent: true,
    });
    expect(d.createUser).toHaveBeenCalledWith({
      email: INPUT.email,
      email_confirm: true,
      app_metadata: { learn_email_unconfirmed: true },
    });
    expect(d.addPerson).toHaveBeenCalledWith({
      owner: OWNER,
      email: INPUT.email,
      name: INPUT.name,
      destination: INPUT.destination,
      reason: null,
    });
    expect(d.sendInvite).toHaveBeenCalledWith({
      profileId: NEW_ID,
      email: INPUT.email,
      destination: INPUT.destination,
    });
    expect(d.deleteUser).not.toHaveBeenCalled();
  });

  it("passes their own workspace and its reason through", async () => {
    const d = deps();
    const own = { ...INPUT, destination: "own_workspace_free" as const, reason: "Pilot" };
    await expect(addPerson(OWNER, own, d)).resolves.toMatchObject({
      status: "added",
      destination: "own_workspace_free",
    });
    expect(d.addPerson).toHaveBeenCalledWith(
      expect.objectContaining({ destination: "own_workspace_free", reason: "Pilot" }),
    );
  });

  it("uses an account the address already has, when the database allows it", async () => {
    const d = deps({ exists: true });
    await expect(addPerson(OWNER, INPUT, d)).resolves.toMatchObject({ status: "added" });
    expect(d.addPerson).toHaveBeenCalled();
    expect(d.deleteUser).not.toHaveBeenCalled();
    expect(errors).not.toHaveBeenCalled();
  });

  it("still answers added, with emailSent false, when the invitation does not go", async () => {
    const d = deps({ emailSent: false });
    await expect(addPerson(OWNER, INPUT, d)).resolves.toMatchObject({
      status: "added",
      profileId: NEW_ID,
      emailSent: false,
    });
    expect(d.deleteUser).not.toHaveBeenCalled();
  });

  it.each([
    "already_added",
    "already_teaches",
    "student",
    "no_account",
    "not_owner",
    "invalid",
  ] as const)(
    "answers %s with its sentence and sends nothing, for an existing account",
    async (outcome) => {
      const d = deps({ exists: true, outcome });
      await expect(addPerson(OWNER, INPUT, d)).resolves.toEqual({
        status: "error",
        message: ADD_PERSON_REFUSALS[outcome],
      });
      expect(d.sendInvite).not.toHaveBeenCalled();
      // Somebody else's account is never deleted.
      expect(d.deleteUser).not.toHaveBeenCalled();
    },
  );

  it("deletes an account it just made when the database refuses it", async () => {
    const d = deps({ outcome: "invalid" });
    await expect(addPerson(OWNER, INPUT, d)).resolves.toMatchObject({ status: "error" });
    expect(d.deleteUser).toHaveBeenCalledWith(NEW_ID);
    expect(d.sendInvite).not.toHaveBeenCalled();
  });

  it("deletes an account it just made when the database call fails, and says so", async () => {
    const d = deps();
    d.addPerson.mockRejectedValueOnce(new Error("owner_add_person: 57014"));
    d.deleteUser.mockResolvedValueOnce({ error: { status: 500 } });
    await expect(addPerson(OWNER, INPUT, d)).resolves.toEqual({
      status: "error",
      message: ADD_PERSON_REFUSALS.failed,
    });
    expect(d.deleteUser).toHaveBeenCalledWith(NEW_ID);
    expect(errors).toHaveBeenCalledWith(
      "[owner] removing an account the add could not use failed",
      expect.anything(),
    );
  });

  it("answers failed when the account cannot be made, and tries nothing more", async () => {
    const d = deps();
    d.createUser.mockResolvedValueOnce({ data: null, error: { status: 500, code: "unexpected" } });
    await expect(addPerson(OWNER, INPUT, d)).resolves.toEqual({
      status: "error",
      message: ADD_PERSON_REFUSALS.failed,
    });
    expect(d.addPerson).not.toHaveBeenCalled();

    d.createUser.mockRejectedValueOnce(new Error("ada@school.edu"));
    await expect(addPerson(OWNER, INPUT, d)).resolves.toMatchObject({ status: "error" });
    expect(JSON.stringify(errors.mock.calls)).not.toContain("ada@school.edu");
  });

  it("reads added with no account id as a failure", async () => {
    const d = deps();
    d.addPerson.mockResolvedValueOnce({ outcome: "added", profileId: null, orgId: null });
    await expect(addPerson(OWNER, INPUT, d)).resolves.toEqual({
      status: "error",
      message: ADD_PERSON_REFUSALS.failed,
    });
    expect(d.deleteUser).toHaveBeenCalledWith(NEW_ID);
  });
});
