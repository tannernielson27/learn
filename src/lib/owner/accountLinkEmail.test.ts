import { describe, expect, it, vi } from "vitest";
import type { EmailMessage, Mailer } from "@/lib/email";
import { EmailError } from "@/lib/email";
import { createMemoryEmailLog } from "@/lib/email/memoryLog";
import { createLoggedEmailSender } from "@/lib/email/send";
import { accountLink, sendOwnerAccountLink, type AccountLinkDeps } from "./accountLinkEmail";

const OWNER = "00000000-0000-4000-8000-000000000688";
const PERSON = {
  profileId: "00000000-0000-4000-8000-0000000006b1",
  email: "ada@school.edu",
  role: "instructor" as const,
};
const TOKEN_HASH = "0a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5";
const FORGED = new Headers({ host: "evil.example", "x-forwarded-proto": "https" });
const PRODUCTION = { VERCEL_ENV: "production", SITE_URL: "https://learn.example" };

function setup(
  overrides: Partial<AccountLinkDeps> & { send?: Mailer["send"]; suppressed?: string[] } = {},
) {
  const { send: mailerSend, suppressed, ...rest } = overrides;
  const mailer = { send: vi.fn(mailerSend ?? (async () => ({ id: "re_1" }))) };
  const log = createMemoryEmailLog({ suppressed });
  const deps: AccountLinkDeps = {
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

function linkIn(message: EmailMessage): URL {
  const match = /https:\/\/\S+/.exec(message.text);
  expect(match).not.toBeNull();
  return new URL(match![0]);
}

describe("accountLink", () => {
  it("is /auth/confirm on the origin with the token hash and type=email, home for a sign-in", () => {
    const link = new URL(accountLink("https://learn.example", "sign_in", "admin", TOKEN_HASH));
    expect(link.origin).toBe("https://learn.example");
    expect(link.pathname).toBe("/auth/confirm");
    expect(link.searchParams.get("token_hash")).toBe(TOKEN_HASH);
    expect(link.searchParams.get("type")).toBe("email");
    expect(link.searchParams.get("next")).toBe("/author");
  });

  it("sends a student home to /learn", () => {
    const link = new URL(accountLink("https://learn.example", "sign_in", "student", TOKEN_HASH));
    expect(link.searchParams.get("next")).toBe("/learn");
  });

  it("sends a reset to the password page first, then home", () => {
    const link = new URL(accountLink("https://learn.example", "reset", "instructor", TOKEN_HASH));
    expect(link.searchParams.get("next")).toBe("/account/password?next=%2Fauthor");
    expect(link.searchParams.get("type")).toBe("email");
  });
});

describe("sendOwnerAccountLink", () => {
  it.each([
    ["sign_in", "Your LeaRN sign-in link", "/author"],
    ["reset", "Choose a new LeaRN password", "/account/password?next=%2Fauthor"],
  ] as const)(
    "sends a %s link through the email log, with the owner as cause",
    async (kind, subject, next) => {
      const { deps, mailer, log } = setup();
      await expect(sendOwnerAccountLink(kind, PERSON, OWNER, deps)).resolves.toBe("sent");

      expect(deps.generateLink).toHaveBeenCalledWith({ type: "magiclink", email: PERSON.email });
      const message = mailer.send.mock.calls[0]![0] as EmailMessage;
      expect(message.to).toBe(PERSON.email);
      expect(message.subject).toBe(subject);
      expect(message.idempotencyKey).toBe(`owner_${kind}:${PERSON.profileId}:n1`);
      const link = linkIn(message);
      expect(link.origin).toBe("https://learn.example");
      expect(link.searchParams.get("token_hash")).toBe(TOKEN_HASH);
      expect(link.searchParams.get("type")).toBe("email");
      expect(link.searchParams.get("next")).toBe(next);
      expect(log.rows()).toEqual([
        expect.objectContaining({
          kind,
          profileId: PERSON.profileId,
          causedBy: OWNER,
          status: "sent",
        }),
      ]);
    },
  );

  it("builds the link on the canonical origin, never the request's forged host", async () => {
    const { deps, mailer } = setup();
    await sendOwnerAccountLink("sign_in", PERSON, OWNER, deps);
    const message = mailer.send.mock.calls[0]![0] as EmailMessage;
    expect(message.html).not.toContain("evil.example");
    expect(message.text).not.toContain("evil.example");
  });

  it("sends nothing to an address on the do-not-send list, and says so", async () => {
    const { deps, mailer, log } = setup({ suppressed: ["Ada@School.edu"] });
    await expect(sendOwnerAccountLink("reset", PERSON, OWNER, deps)).resolves.toBe("suppressed");
    expect(mailer.send).not.toHaveBeenCalled();
    expect(log.rows()[0]?.status).toBe("suppressed");
  });

  it("sends nothing when the link names another account", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const { deps, mailer } = setup({
      generateLink: vi.fn(async () => ({
        data: { properties: { hashed_token: TOKEN_HASH }, user: { id: "someone-else" } },
        error: null,
      })),
    });
    await expect(sendOwnerAccountLink("sign_in", PERSON, OWNER, deps)).resolves.toBe("failed");
    expect(mailer.send).not.toHaveBeenCalled();
    expect(JSON.stringify(errors.mock.calls)).toContain("other_account");
    errors.mockRestore();
  });

  it("answers failed, logging no address or token, when no link can be made", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const { deps, mailer } = setup({
      generateLink: vi.fn(async () => ({ data: null, error: { code: "user_not_found" } })),
    });
    await expect(sendOwnerAccountLink("sign_in", PERSON, OWNER, deps)).resolves.toBe("failed");
    expect(mailer.send).not.toHaveBeenCalled();
    const logged = JSON.stringify(errors.mock.calls);
    expect(logged).toContain("user_not_found");
    expect(logged).not.toContain(PERSON.email);
    errors.mockRestore();
  });

  it("answers failed when there is no token in the answer", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const { deps } = setup({
      generateLink: vi.fn(async () => ({
        data: { properties: null, user: { id: PERSON.profileId } },
        error: null,
      })),
    });
    await expect(sendOwnerAccountLink("sign_in", PERSON, OWNER, deps)).resolves.toBe("failed");
    expect(JSON.stringify(errors.mock.calls)).toContain("no_token");
    errors.mockRestore();
  });

  it("answers failed when the mailer refuses, and when anything throws", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const refused = setup({
      send: async () => {
        throw new EmailError("rate_limited", "slow down");
      },
    });
    await expect(sendOwnerAccountLink("sign_in", PERSON, OWNER, refused.deps)).resolves.toBe(
      "failed",
    );
    const broken = setup({
      generateLink: vi.fn(async () => {
        throw new Error("network");
      }),
    });
    await expect(sendOwnerAccountLink("sign_in", PERSON, OWNER, broken.deps)).resolves.toBe(
      "failed",
    );
    expect(JSON.stringify(errors.mock.calls)).not.toContain(TOKEN_HASH);
    errors.mockRestore();
  });

  it("uses sendLoggedEmail and a random nonce when none is given", async () => {
    const { deps } = setup();
    const send = vi.fn(async () => ({ status: "sent" as const, logId: "l", resendId: "r" }));
    await sendOwnerAccountLink("sign_in", PERSON, OWNER, { ...deps, send, nonce: undefined });
    const call = (send.mock.calls[0] as unknown as [{ idempotencyKey: string }])[0];
    expect(call.idempotencyKey).toMatch(/^owner_sign_in:[0-9a-f-]+:[0-9a-f-]{36}$/);
  });
});
