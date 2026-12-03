import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OwnerGrantStore } from "@/lib/supabase/ownerGrants";
import { OWNER_LIMIT_MESSAGES } from "./addLimit";
import {
  FREE_ACCESS_MESSAGES,
  emailSentence,
  giveAccessAnswer,
  programAnswer,
  revokeAnswer,
  runFreeAccessAction,
  sendFreeAccessEmail,
  type FreeAccessDeps,
  type GrantPerson,
} from "./freeAccess";
import { FREE_ACCESS_FIELD_MESSAGES } from "./freeAccessState";

const OWNER = "00000000-0000-4000-8000-000000000689";
const GRANT = "00000000-0000-4000-8000-0000000006c1";
const BEA: GrantPerson = {
  profileId: "00000000-0000-4000-8000-0000000006b1",
  email: "bea@school.edu",
  displayName: "Bea Ward",
  orgId: "00000000-0000-4000-8000-0000000006f1",
  workspaceName: "Ward 4",
  isFounder: true,
};

let store: { [K in keyof OwnerGrantStore]: ReturnType<typeof vi.fn> };
let deps: FreeAccessDeps & {
  [K in "takeLimit" | "readPerson" | "sendEmail"]: ReturnType<typeof vi.fn>;
};
let order: string[];

beforeEach(() => {
  order = [];
  store = {
    giveAccess: vi.fn(async () => {
      order.push("grant");
      return { outcome: "granted", expiresAt: "2031-04-01T06:00:00Z" };
    }),
    giveProgram: vi.fn(async () => ({ outcome: "granted", expiresAt: "2031-09-01T06:00:00Z" })),
    extendProgram: vi.fn(async () => ({ outcome: "extended", expiresAt: "2032-09-01T06:00:00Z" })),
    revokeProgram: vi.fn(async () => ({ outcome: "revoked", grantsRevoked: 2 })),
    revokeAccess: vi.fn(async () => ({
      outcome: "revoked",
      orgId: BEA.orgId,
      kind: "beta",
      founderProfileId: BEA.profileId,
    })),
    listFreeAccess: vi.fn(),
  };
  deps = {
    takeLimit: vi.fn(async () => "ok" as const),
    readPerson: vi.fn(async () => BEA),
    store: () => store as unknown as OwnerGrantStore,
    sendEmail: vi.fn(async () => {
      order.push("email");
      return "sent" as const;
    }),
  };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const GIVE = {
  action: "give_access",
  profileId: BEA.profileId,
  kind: "beta",
  reason: "Spring pilot",
  endsOn: "2031-03-31",
} as const;

describe("runFreeAccessAction: Give free access", () => {
  it("grants, then emails the founder, and says both", async () => {
    expect(await runFreeAccessAction(OWNER, GIVE, deps)).toEqual({
      status: "done",
      action: "give_access",
      message:
        "Ward 4 has beta access through 31 March 2031. An email is on its way to bea@school.edu.",
    });
    expect(store.giveAccess).toHaveBeenCalledWith({
      owner: OWNER,
      orgId: BEA.orgId,
      kind: "beta",
      reason: "Spring pilot",
      endsOn: "2031-03-31",
    });
    expect(deps.sendEmail).toHaveBeenCalledWith(
      {
        event: "granted",
        access: "free_access",
        expiresAt: "2031-04-01T06:00:00Z",
        teacherCap: null,
      },
      { profileId: BEA.profileId, email: BEA.email },
    );
    expect(order).toEqual(["grant", "email"]);
  });

  it("keeps the grant when the email does not send, and says so", async () => {
    deps.sendEmail.mockResolvedValue("failed");
    store.giveAccess.mockResolvedValue({ outcome: "granted", expiresAt: null });
    const answer = await runFreeAccessAction(OWNER, { ...GIVE, kind: "grandfathered" }, deps);
    expect(answer).toEqual({
      status: "done",
      action: "give_access",
      message:
        "Ward 4 has free access (grandfathered) with no end date. The email to bea@school.edu did not send; the change stands.",
    });
  });

  it("stops at the rate limit, before reading anyone", async () => {
    deps.takeLimit.mockResolvedValue("rate_limited");
    expect(await runFreeAccessAction(OWNER, GIVE, deps)).toEqual({
      status: "error",
      action: "give_access",
      message: OWNER_LIMIT_MESSAGES.rate_limited,
    });
    expect(deps.readPerson).not.toHaveBeenCalled();
    expect(store.giveAccess).not.toHaveBeenCalled();
  });

  it("gives only on the row of the person who started the workspace", async () => {
    deps.readPerson.mockResolvedValue({ ...BEA, isFounder: false });
    const answer = await runFreeAccessAction(OWNER, GIVE, deps);
    expect(answer).toMatchObject({ status: "error" });
    expect(answer.message).toContain("Bea Ward did not start the workspace");
    expect(store.giveAccess).not.toHaveBeenCalled();
  });

  it("answers not found for a missing person, and nothing was done when reading fails", async () => {
    deps.readPerson.mockResolvedValueOnce(null);
    expect(await runFreeAccessAction(OWNER, GIVE, deps)).toMatchObject({
      message: FREE_ACCESS_MESSAGES.notFound,
    });
    deps.readPerson.mockRejectedValueOnce(new Error("profiles: 500"));
    expect(await runFreeAccessAction(OWNER, GIVE, deps)).toMatchObject({
      status: "error",
      message: FREE_ACCESS_MESSAGES.failed,
    });
  });

  it("sends nothing when the database refuses, and says why", async () => {
    store.giveAccess.mockResolvedValue({ outcome: "has_access", expiresAt: null });
    expect(await runFreeAccessAction(OWNER, GIVE, deps)).toEqual({
      status: "error",
      action: "give_access",
      message: "Ward 4 already has free access or a Program. Revoke it first. Nothing was given.",
    });
    expect(deps.sendEmail).not.toHaveBeenCalled();
  });
});

describe("runFreeAccessAction: Program", () => {
  const PROGRAM = {
    action: "give_program",
    profileId: BEA.profileId,
    kind: "program",
    band: "L",
    teacherCap: null,
    startsOn: null,
    endsOn: "2031-08-31",
    contractRef: "INV-1",
    reason: null,
  } as const;

  it("gives a Program by the founder's address and emails its end and its teachers", async () => {
    expect(await runFreeAccessAction(OWNER, PROGRAM, deps)).toEqual({
      status: "done",
      action: "give_program",
      message:
        "Ward 4 has a Program through 31 August 2031, up to 80 teachers. An email is on its way to bea@school.edu.",
    });
    expect(store.giveProgram).toHaveBeenCalledWith({
      owner: OWNER,
      founderEmail: "bea@school.edu",
      kind: "program",
      band: "L",
      teacherCap: null,
      startsOn: null,
      endsOn: "2031-08-31",
      contractRef: "INV-1",
      reason: null,
    });
    expect(deps.sendEmail.mock.calls[0]?.[0]).toEqual({
      event: "granted",
      access: "program",
      expiresAt: "2031-09-01T06:00:00Z",
      teacherCap: 80,
    });
  });

  it("gives an XL trial with its own cap", async () => {
    const answer = await runFreeAccessAction(
      OWNER,
      { ...PROGRAM, kind: "program_trial", band: "XL", teacherCap: 120, endsOn: null },
      deps,
    );
    expect(answer.message).toContain(
      "Ward 4 has a Program trial through 31 August 2031, up to 120 teachers.",
    );
  });

  it("passes on #664's refusals as sentences", async () => {
    store.giveProgram.mockResolvedValue({ outcome: "trial_used", expiresAt: null });
    expect(await runFreeAccessAction(OWNER, PROGRAM, deps)).toEqual({
      status: "error",
      action: "give_program",
      message: "Ward 4 has had its Program trial. There is one per workspace.",
    });
    expect(deps.sendEmail).not.toHaveBeenCalled();
  });

  it("extends a Program and emails the new last day", async () => {
    deps.sendEmail.mockResolvedValue("suppressed");
    expect(
      await runFreeAccessAction(
        OWNER,
        { action: "extend_program", profileId: BEA.profileId, endsOn: "2032-08-31" },
        deps,
      ),
    ).toEqual({
      status: "done",
      action: "extend_program",
      message:
        "Ward 4's Program now runs through 31 August 2032. No email was sent: bea@school.edu is on the do-not-send list.",
    });
    expect(store.extendProgram).toHaveBeenCalledWith({
      owner: OWNER,
      founderEmail: "bea@school.edu",
      endsOn: "2032-08-31",
    });
    expect(deps.sendEmail.mock.calls[0]?.[0]).toMatchObject({
      event: "extended",
      access: "program",
    });
  });

  it("says there is nothing to extend", async () => {
    store.extendProgram.mockResolvedValue({ outcome: "no_program", expiresAt: null });
    expect(
      await runFreeAccessAction(
        OWNER,
        { action: "extend_program", profileId: BEA.profileId, endsOn: "2032-08-31" },
        deps,
      ),
    ).toMatchObject({ status: "error", message: "Ward 4 has no Program to extend." });
  });

  it("answers nothing was done when the database throws", async () => {
    store.giveProgram.mockRejectedValue(new Error("owner_give_program: 57014"));
    expect(await runFreeAccessAction(OWNER, PROGRAM, deps)).toMatchObject({
      status: "error",
      message: FREE_ACCESS_MESSAGES.failed,
    });
  });
});

describe("runFreeAccessAction: Revoke", () => {
  const REVOKE = {
    action: "revoke",
    grantId: GRANT,
    reason: "Pilot over",
    tellThem: false,
  } as const;

  it("revokes and emails nobody unless Tell them was ticked", async () => {
    expect(await runFreeAccessAction(OWNER, REVOKE, deps)).toEqual({
      status: "done",
      action: "revoke",
      message: "Ward 4's free access is revoked. No email was sent.",
    });
    expect(store.revokeAccess).toHaveBeenCalledWith({
      owner: OWNER,
      grantId: GRANT,
      reason: "Pilot over",
    });
    expect(deps.sendEmail).not.toHaveBeenCalled();
  });

  it("tells the founder when asked", async () => {
    expect(await runFreeAccessAction(OWNER, { ...REVOKE, tellThem: true }, deps)).toMatchObject({
      message: "Ward 4's free access is revoked. An email is on its way to bea@school.edu.",
    });
    expect(deps.sendEmail).toHaveBeenCalledWith(
      { event: "revoked", access: "free_access", expiresAt: null, teacherCap: null },
      { profileId: BEA.profileId, email: BEA.email },
    );
  });

  it("revokes a Program through revoke_program, by the founder's address", async () => {
    store.revokeAccess.mockResolvedValue({
      outcome: "program",
      orgId: BEA.orgId,
      kind: "program_trial",
      founderProfileId: BEA.profileId,
    });
    expect(await runFreeAccessAction(OWNER, { ...REVOKE, tellThem: true }, deps)).toMatchObject({
      status: "done",
      message: "Ward 4's Program is revoked. An email is on its way to bea@school.edu.",
    });
    expect(store.revokeProgram).toHaveBeenCalledWith({
      owner: OWNER,
      founderEmail: "bea@school.edu",
      reason: "Pilot over",
    });
    expect(deps.sendEmail.mock.calls[0]?.[0]).toMatchObject({ access: "program_trial" });
  });

  it("says when a Program had nothing open, and when its founder moved", async () => {
    store.revokeAccess.mockResolvedValue({
      outcome: "program",
      orgId: BEA.orgId,
      kind: "program",
      founderProfileId: BEA.profileId,
    });
    store.revokeProgram.mockResolvedValueOnce({ outcome: "revoked", grantsRevoked: 0 });
    expect(await runFreeAccessAction(OWNER, REVOKE, deps)).toMatchObject({
      message: "Ward 4 had no open Program. Nothing changed.",
    });

    store.revokeProgram.mockResolvedValueOnce({ outcome: "unknown_founder", grantsRevoked: 0 });
    expect(await runFreeAccessAction(OWNER, REVOKE, deps)).toMatchObject({ status: "error" });

    deps.readPerson.mockResolvedValue({ ...BEA, orgId: "elsewhere" });
    const moved = await runFreeAccessAction(OWNER, REVOKE, deps);
    expect(moved).toMatchObject({ status: "error" });
    expect(moved.message).toContain("scripts/program.mjs");
  });

  it("refuses the shared workspace and a semester pass, and says an ended one changed nothing", async () => {
    store.revokeAccess.mockResolvedValueOnce({
      outcome: "shared",
      orgId: null,
      kind: "exempt",
      founderProfileId: null,
    });
    expect(await runFreeAccessAction(OWNER, REVOKE, deps)).toMatchObject({ status: "error" });
    store.revokeAccess.mockResolvedValueOnce({
      outcome: "already_ended",
      orgId: null,
      kind: "beta",
      founderProfileId: null,
    });
    expect(await runFreeAccessAction(OWNER, REVOKE, deps)).toMatchObject({
      status: "done",
      message: "That free access had already ended. Nothing changed.",
    });
  });

  it("revokes a workspace nobody started without an email", async () => {
    store.revokeAccess.mockResolvedValue({
      outcome: "revoked",
      orgId: "org",
      kind: "grandfathered",
      founderProfileId: null,
    });
    expect(await runFreeAccessAction(OWNER, { ...REVOKE, tellThem: true }, deps)).toMatchObject({
      message:
        "That workspace's free access is revoked. Nobody started that workspace, so no email was sent.",
    });
  });
});

describe("the answers", () => {
  it("words every database answer as a sentence", () => {
    for (const outcome of [
      "bad_kind",
      "bad_reason",
      "bad_dates",
      "has_access",
      "paid_plan",
      "not_found",
      "not_owner",
      "invalid",
    ] as const) {
      expect(giveAccessAnswer(outcome, "Ward 4").message).toMatch(/\.$/);
    }
    for (const outcome of [
      "unknown_founder",
      "bad_band",
      "bad_dates",
      "bad_ref",
      "has_program",
      "trial_used",
      "no_program",
      "paid_plan",
      "invalid",
      "not_owner",
      "granted",
    ] as const) {
      expect(programAnswer(outcome, "Ward 4").message).toMatch(/\.$/);
    }
    for (const outcome of [
      "already_ended",
      "not_free",
      "shared",
      "bad_reason",
      "not_owner",
      "not_found",
    ] as const) {
      expect(revokeAnswer(outcome).message).toMatch(/\.$/);
    }
    expect(programAnswer("bad_ref", "W")).toMatchObject({
      message: FREE_ACCESS_FIELD_MESSAGES.contractRef,
      field: "contract_ref",
    });
    expect(emailSentence("failed", "a@b.c")).toBe(
      "The email to a@b.c did not send; the change stands.",
    );
  });
});

describe("sendFreeAccessEmail", () => {
  const headers = new Headers({ host: "learn.example", "x-forwarded-proto": "https" });
  const env = { VERCEL_ENV: "preview", VERCEL_URL: "learn.example" };

  it("sends access_granted to the founder with the workspace link, logged against the owner", async () => {
    const send = vi.fn(async () => ({ status: "sent" as const, logId: "l", resendId: "r" }));
    expect(
      await sendFreeAccessEmail(
        { event: "granted", access: "program", expiresAt: "2031-09-01T06:00:00Z", teacherCap: 80 },
        { profileId: BEA.profileId, email: BEA.email },
        OWNER,
        { requestHeaders: headers, env, send, nonce: () => "n1" },
      ),
    ).toBe("sent");
    const sent = (send.mock.calls[0] as unknown[])[0] as Record<string, string>;
    expect(sent).toMatchObject({
      kind: "access_granted",
      to: "bea@school.edu",
      profileId: BEA.profileId,
      causedBy: OWNER,
      subject: "Your LeaRN Program has started",
      idempotencyKey: `owner_access_granted:${BEA.profileId}:n1`,
    });
    expect(sent.text).toContain("https://learn.example/sign-in?next=%2Fauthor%2Fworkspace");
    expect(sent.text).toContain("through 31 August 2031, for up to 80 teachers.");
    expect(sent.idempotencyKey).not.toContain("bea@");
  });

  it("sends access_revoked for a revoke, and answers suppressed or failed", async () => {
    const suppressed = vi.fn(async () => ({ status: "suppressed" as const, logId: "l" }));
    expect(
      await sendFreeAccessEmail(
        { event: "revoked", access: "free_access", expiresAt: null, teacherCap: null },
        { profileId: BEA.profileId, email: BEA.email },
        OWNER,
        { requestHeaders: headers, env, send: suppressed },
      ),
    ).toBe("suppressed");
    expect((suppressed.mock.calls[0] as unknown[])[0]).toMatchObject({ kind: "access_revoked" });

    const failed = vi.fn(async () => ({
      status: "failed" as const,
      logId: null,
      errorKind: "log_unavailable" as const,
      retryable: true,
    }));
    expect(
      await sendFreeAccessEmail(
        { event: "granted", access: "free_access", expiresAt: null, teacherCap: null },
        { profileId: BEA.profileId, email: BEA.email },
        OWNER,
        { requestHeaders: headers, env, send: failed },
      ),
    ).toBe("failed");
  });

  it("never throws", async () => {
    const send = vi.fn(async () => {
      throw new Error("boom");
    });
    expect(
      await sendFreeAccessEmail(
        { event: "granted", access: "free_access", expiresAt: null, teacherCap: null },
        { profileId: BEA.profileId, email: BEA.email },
        OWNER,
        { requestHeaders: headers, env, send },
      ),
    ).toBe("failed");
  });
});
