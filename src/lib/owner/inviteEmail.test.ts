import { describe, expect, it, vi } from "vitest";
import type { EmailMessage, Mailer } from "@/lib/email";
import { EmailError } from "@/lib/email";
import { createMemoryEmailLog } from "@/lib/email/memoryLog";
import { createLoggedEmailSender } from "@/lib/email/send";
import { OWNER_INVITE_SUBJECT } from "@/lib/email/templates/ownerInvite";
import { ownerInviteLink, sendOwnerInviteEmail, type OwnerInviteDeps } from "./inviteEmail";

const OWNER = "00000000-0000-4000-8000-000000000687";
const PERSON = {
  profileId: "00000000-0000-4000-8000-0000000006a1",
  email: "ada@school.edu",
  destination: "shared_workspace_teacher" as const,
};
const TOKEN_HASH = "9f8e7d6c5b4a3f2e1d0c9b8a7f6e5d4c3b2a1f0e9d8c7b6a5f4e3d2c";
const FORGED = new Headers({ host: "evil.example", "x-forwarded-proto": "https" });
const PRODUCTION = { VERCEL_ENV: "production", SITE_URL: "https://learn.example" };

function setup(
  overrides: Partial<OwnerInviteDeps> & { send?: Mailer["send"]; suppressed?: string[] } = {},
) {
  const { send: mailerSend, suppressed, ...rest } = overrides;
  const mailer = { send: vi.fn(mailerSend ?? (async () => ({ id: "re_1" }))) };
  const log = createMemoryEmailLog({ suppressed });
  const deps: OwnerInviteDeps = {
    requestHeaders: FORGED,
    env: PRODUCTION,
    generateLink: vi.fn(async () => ({
      data: { properties: { hashed_token: TOKEN_HASH }, user: { id: PERSON.profileId } },
      error: null,
    })),
    send: createLoggedEmailSender({ mailer, log }),
    nonce: () => "n1",
    ...rest,
  };
  return { deps, mailer, log };
}

describe("ownerInviteLink", () => {
  it("lands on /auth/confirm on the given origin, going on to the library", () => {
    const link = new URL(ownerInviteLink("https://learn.example", TOKEN_HASH));
    expect(link.origin).toBe("https://learn.example");
    expect(link.pathname).toBe("/auth/confirm");
    expect(link.searchParams.get("next")).toBe("/author");
    expect(link.searchParams.get("token_hash")).toBe(TOKEN_HASH);
    expect(link.searchParams.get("type")).toBe("email");
  });
});

describe("sendOwnerInviteEmail", () => {
  it("sends the invitation through the email log as owner_invite, with the owner as cause", async () => {
    const { deps, mailer, log } = setup();
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(sendOwnerInviteEmail(PERSON, OWNER, deps)).resolves.toBe(true);

    expect(deps.generateLink).toHaveBeenCalledWith({ type: "magiclink", email: PERSON.email });
    const message = mailer.send.mock.calls[0]![0] as EmailMessage;
    expect(message.to).toBe(PERSON.email);
    expect(message.subject).toBe(OWNER_INVITE_SUBJECT);
    expect(message.idempotencyKey).toBe(`owner_invite:${PERSON.profileId}:n1`);
    // The canonical origin, never the forged Host.
    expect(message.text).toContain(
      `https://learn.example/auth/confirm?next=%2Fauthor&token_hash=${TOKEN_HASH}&type=email`,
    );
    expect(message.text).not.toContain("evil.example");
    expect(log.rows()).toEqual([
      expect.objectContaining({
        kind: "owner_invite",
        recipientEmail: PERSON.email,
        profileId: PERSON.profileId,
        causedBy: OWNER,
        status: "sent",
      }),
    ]);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it("answers false, sending nothing, when the link cannot be made", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const failed = setup({
      generateLink: vi.fn(async () => ({ data: null, error: { status: 500, code: "x" } })),
    });
    await expect(sendOwnerInviteEmail(PERSON, OWNER, failed.deps)).resolves.toBe(false);
    expect(failed.mailer.send).not.toHaveBeenCalled();

    const noToken = setup({
      generateLink: vi.fn(async () => ({ data: { user: { id: PERSON.profileId } }, error: null })),
    });
    await expect(sendOwnerInviteEmail(PERSON, OWNER, noToken.deps)).resolves.toBe(false);
    expect(noToken.mailer.send).not.toHaveBeenCalled();

    const thrown = setup({
      generateLink: vi.fn(async () => {
        throw new Error("ada@school.edu down");
      }),
    });
    await expect(sendOwnerInviteEmail(PERSON, OWNER, thrown.deps)).resolves.toBe(false);
    // Never the address.
    expect(JSON.stringify(errors.mock.calls)).not.toContain("ada@school.edu");
    errors.mockRestore();
  });

  it("sends nothing when the address's account is not the one added", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const { deps, mailer } = setup({
      generateLink: vi.fn(async () => ({
        data: { properties: { hashed_token: TOKEN_HASH }, user: { id: "someone-else" } },
        error: null,
      })),
    });
    await expect(sendOwnerInviteEmail(PERSON, OWNER, deps)).resolves.toBe(false);
    expect(mailer.send).not.toHaveBeenCalled();
    expect(errors).toHaveBeenCalledWith(
      "[owner] making the invitation link failed",
      expect.objectContaining({ code: "other_account" }),
    );
    errors.mockRestore();
  });

  it("answers false when the mailer fails or the address is on the do-not-send list", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const failing = setup({
      send: async () => {
        throw new EmailError("unavailable", "Resend is down");
      },
    });
    await expect(sendOwnerInviteEmail(PERSON, OWNER, failing.deps)).resolves.toBe(false);
    expect(failing.log.rows()[0]).toMatchObject({ status: "failed", errorKind: "unavailable" });

    const suppressed = setup({ suppressed: [PERSON.email] });
    await expect(sendOwnerInviteEmail(PERSON, OWNER, suppressed.deps)).resolves.toBe(false);
    expect(suppressed.mailer.send).not.toHaveBeenCalled();
    errors.mockRestore();
  });
});
