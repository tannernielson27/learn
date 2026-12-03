// #686: the sign-in, reset and class invite emails, made with the admin API and sent by the app.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EmailError, type EmailMessage, type Mailer } from "@/lib/email";
import { createMemoryEmailLog, type MemoryEmailLog } from "@/lib/email/memoryLog";
import { createLoggedEmailSender, type EmailLogStore } from "@/lib/email/send";
import { CLASS_INVITE_SUBJECT } from "@/lib/email/templates/classInvite";
import { MAGIC_LINK_SUBJECT } from "@/lib/email/templates/magicLink";
import { PASSWORD_RESET_SUBJECT } from "@/lib/email/templates/passwordReset";
import {
  authConfirmLink,
  sendClassInviteEmail,
  sendSignInEmail,
  type AuthEmailDeps,
} from "./authEmail";

const ADDRESS = "nurse@school.edu";
const USER_ID = "00000000-0000-4000-8000-0000000006a6";
const TOKEN_HASH = "4f3c2b1a0e9d8c7b6a5f4e3d2c1b0a9f8e7d6c5b4a3f2e1d0c9b8a7f";
const CODE = "482913";

// A request whose Host a caller forged, arriving at production, where SITE_URL is the truth.
const FORGED = new Headers({ host: "evil.example", "x-forwarded-proto": "https" });
const PRODUCTION = { VERCEL_ENV: "production", SITE_URL: "https://learn.example" };

function mailer(send: Mailer["send"] = async () => ({ id: "m-1" })) {
  return { send: vi.fn(send) };
}

type TestDeps = AuthEmailDeps & {
  mailer: ReturnType<typeof mailer>;
  log: MemoryEmailLog;
  generateLink: ReturnType<typeof vi.fn>;
};

function generated() {
  return {
    data: {
      properties: { hashed_token: TOKEN_HASH, email_otp: CODE },
      user: { id: USER_ID },
    },
    error: null,
  };
}

/** The real `sendLoggedEmail` over a fake mailer and the in-memory email log. */
function deps(
  overrides: {
    mailer?: ReturnType<typeof mailer>;
    suppressed?: string[];
    log?: EmailLogStore;
  } & Partial<AuthEmailDeps> = {},
): TestDeps {
  const { mailer: m = mailer(), suppressed, log: customLog, ...rest } = overrides;
  const log = createMemoryEmailLog({ suppressed });
  return {
    requestHeaders: FORGED,
    env: PRODUCTION,
    generateLink: vi.fn(async () => generated()),
    send: createLoggedEmailSender({ mailer: m, log: customLog ?? log }),
    ...rest,
    mailer: m,
    log,
  } as TestDeps;
}

function sentMessage(d: TestDeps): EmailMessage {
  return d.mailer.send.mock.calls[0]![0] as EmailMessage;
}

function linkIn(message: EmailMessage): URL {
  const found = message.text.match(/https?:\/\/\S+\/auth\/confirm\?\S+/)?.[0];
  expect(found).toBeTruthy();
  return new URL(found!);
}

const logged = vi.spyOn(console, "error").mockImplementation(() => {});
beforeEach(() => logged.mockClear());
function everythingLogged(): string {
  return JSON.stringify(logged.mock.calls).toLowerCase();
}

describe("authConfirmLink", () => {
  it("builds /auth/confirm on the origin with a safe next, the token hash and type email", () => {
    const link = new URL(authConfirmLink("https://learn.example", "/author/quizzes", "abc"));
    expect(link.origin).toBe("https://learn.example");
    expect(link.pathname).toBe("/auth/confirm");
    expect(link.searchParams.get("next")).toBe("/author/quizzes");
    expect(link.searchParams.get("token_hash")).toBe("abc");
    expect(link.searchParams.get("type")).toBe("email");
  });

  it("never carries an unsafe next", () => {
    const link = new URL(authConfirmLink("https://learn.example", "//evil.example", "abc"));
    expect(link.searchParams.get("next")).toBe("/author");
  });
});

describe("sendSignInEmail, purpose sign_in", () => {
  it("asks for a recovery token, which GoTrue refuses for an address with no account", async () => {
    const d = deps();
    await sendSignInEmail({ email: ADDRESS, next: "/author", purpose: "sign_in" }, d);
    expect(d.generateLink).toHaveBeenCalledExactlyOnceWith({ type: "recovery", email: ADDRESS });
  });

  it("mails the link on the canonical origin, never the forged Host, with the code", async () => {
    const d = deps();
    const outcome = await sendSignInEmail(
      { email: ADDRESS, next: "/author/quizzes", purpose: "sign_in" },
      d,
    );
    expect(outcome).toBe("sent");
    const message = sentMessage(d);
    expect(message.to).toBe(ADDRESS);
    expect(message.subject).toBe(MAGIC_LINK_SUBJECT);
    const link = linkIn(message);
    expect(link.origin).toBe("https://learn.example");
    expect(link.pathname).toBe("/auth/confirm");
    expect(link.searchParams.get("next")).toBe("/author/quizzes");
    expect(link.searchParams.get("token_hash")).toBe(TOKEN_HASH);
    expect(link.searchParams.get("type")).toBe("email");
    expect(message.text).toContain(CODE);
    expect(message.html).toContain(CODE);
    expect(JSON.stringify(message)).not.toContain("evil.example");
  });

  it("logs it as kind sign_in for the account", async () => {
    const d = deps();
    await sendSignInEmail({ email: ADDRESS, next: "/author", purpose: "sign_in" }, d);
    expect(d.log.rows()).toEqual([
      expect.objectContaining({ kind: "sign_in", profileId: USER_ID, status: "sent" }),
    ]);
  });

  it("sends nothing for an address with no account, and logs no address", async () => {
    const d = deps({
      generateLink: vi.fn(async () => ({
        data: { properties: null, user: null },
        error: { status: 404, code: "user_not_found" },
      })),
    });
    const outcome = await sendSignInEmail(
      { email: ADDRESS, next: "/author", purpose: "sign_in" },
      d,
    );
    expect(outcome).toBe("no_account");
    expect(d.mailer.send).not.toHaveBeenCalled();
    expect(d.log.rows()).toEqual([]);
    expect(everythingLogged()).not.toContain("school.edu");
  });

  it("sends nothing when GoTrue fails, and logs its status and code only", async () => {
    const d = deps({
      generateLink: vi.fn(async () => ({
        data: null,
        error: { status: 500, code: "unexpected_failure", message: `boom ${ADDRESS}` },
      })),
    });
    expect(await sendSignInEmail({ email: ADDRESS, next: "/", purpose: "sign_in" }, d)).toBe(
      "failed",
    );
    expect(d.mailer.send).not.toHaveBeenCalled();
    expect(everythingLogged()).toContain("unexpected_failure");
    expect(everythingLogged()).not.toContain("school.edu");
  });

  it("sends nothing when the answer has no token or no code", async () => {
    for (const properties of [{ email_otp: CODE }, { hashed_token: TOKEN_HASH }]) {
      const d = deps({
        generateLink: vi.fn(async () => ({
          data: { properties, user: { id: USER_ID } },
          error: null,
        })),
      });
      expect(await sendSignInEmail({ email: ADDRESS, next: "/", purpose: "sign_in" }, d)).toBe(
        "failed",
      );
      expect(d.mailer.send).not.toHaveBeenCalled();
    }
  });

  it("answers failed, never throws, when generateLink throws", async () => {
    const d = deps({
      generateLink: vi.fn(async () => {
        throw new Error(`network ${ADDRESS}`);
      }),
    });
    expect(await sendSignInEmail({ email: ADDRESS, next: "/", purpose: "sign_in" }, d)).toBe(
      "failed",
    );
    expect(everythingLogged()).not.toContain("school.edu");
  });

  it("refuses a suppressed address: logged as suppressed, nothing sent", async () => {
    const d = deps({ suppressed: [ADDRESS] });
    expect(await sendSignInEmail({ email: ADDRESS, next: "/", purpose: "sign_in" }, d)).toBe(
      "suppressed",
    );
    expect(d.mailer.send).not.toHaveBeenCalled();
    expect(d.log.rows()[0]).toMatchObject({ status: "suppressed", kind: "sign_in" });
  });

  it("still sends when the email log is down: deliverability beats bookkeeping", async () => {
    const d = deps({
      log: {
        start: async () => {
          throw new Error("log_email_send: 08006");
        },
        finish: async () => {},
      },
    });
    expect(await sendSignInEmail({ email: ADDRESS, next: "/", purpose: "sign_in" }, d)).toBe(
      "sent",
    );
    expect(d.mailer.send).toHaveBeenCalledTimes(1);
    expect(everythingLogged()).toContain("sending without the email log");
    expect(everythingLogged()).not.toContain("school.edu");
  });

  it("answers failed when the mailer refuses", async () => {
    const d = deps({
      mailer: mailer(async () => {
        throw new EmailError("unavailable", "Resend is down.", { status: 503 });
      }),
    });
    expect(await sendSignInEmail({ email: ADDRESS, next: "/", purpose: "sign_in" }, d)).toBe(
      "failed",
    );
  });
});

describe("sendSignInEmail, purpose reset", () => {
  it("mails the reset email, kind reset, landing on choosing a password and then next", async () => {
    const d = deps();
    const outcome = await sendSignInEmail(
      { email: ADDRESS, next: "/author/quizzes", purpose: "reset" },
      d,
    );
    expect(outcome).toBe("sent");
    expect(d.generateLink).toHaveBeenCalledExactlyOnceWith({ type: "recovery", email: ADDRESS });
    const message = sentMessage(d);
    expect(message.subject).toBe(PASSWORD_RESET_SUBJECT);
    const link = linkIn(message);
    expect(link.origin).toBe("https://learn.example");
    expect(link.searchParams.get("next")).toBe("/account/password?next=%2Fauthor%2Fquizzes");
    expect(link.searchParams.get("type")).toBe("email");
    expect(link.searchParams.get("token_hash")).toBe(TOKEN_HASH);
    expect(message.text).toContain(CODE);
    expect(d.log.rows()[0]).toMatchObject({ kind: "reset", profileId: USER_ID });
  });

  it("does not wrap a next that is already the password page", async () => {
    const d = deps();
    await sendSignInEmail(
      { email: ADDRESS, next: "/account/password?next=%2Flearn", purpose: "reset" },
      d,
    );
    expect(linkIn(sentMessage(d)).searchParams.get("next")).toBe("/account/password?next=%2Flearn");
  });

  it("sends nothing for an address with no account", async () => {
    const d = deps({
      generateLink: vi.fn(async () => ({
        data: null,
        error: { status: 404, code: "user_not_found" },
      })),
    });
    expect(await sendSignInEmail({ email: ADDRESS, next: "/", purpose: "reset" }, d)).toBe(
      "no_account",
    );
    expect(d.mailer.send).not.toHaveBeenCalled();
  });
});

describe("sendClassInviteEmail", () => {
  it("asks for a magic link for the account the invite just made or found", async () => {
    const d = deps();
    await sendClassInviteEmail({ email: ADDRESS, next: "/learn" }, d);
    expect(d.generateLink).toHaveBeenCalledExactlyOnceWith({ type: "magiclink", email: ADDRESS });
  });

  it("mails the invite email, kind class_invite, on the canonical origin with the code", async () => {
    const d = deps();
    expect(await sendClassInviteEmail({ email: ADDRESS, next: "/c/abc" }, d)).toBe("sent");
    const message = sentMessage(d);
    expect(message.subject).toBe(CLASS_INVITE_SUBJECT);
    const link = linkIn(message);
    expect(link.origin).toBe("https://learn.example");
    expect(link.searchParams.get("next")).toBe("/c/abc");
    expect(link.searchParams.get("token_hash")).toBe(TOKEN_HASH);
    expect(link.searchParams.get("type")).toBe("email");
    expect(message.text).toContain(CODE);
    expect(d.log.rows()[0]).toMatchObject({ kind: "class_invite", profileId: USER_ID });
  });

  it("refuses a suppressed address", async () => {
    const d = deps({ suppressed: [ADDRESS] });
    expect(await sendClassInviteEmail({ email: ADDRESS, next: "/learn" }, d)).toBe("suppressed");
    expect(d.mailer.send).not.toHaveBeenCalled();
  });
});
