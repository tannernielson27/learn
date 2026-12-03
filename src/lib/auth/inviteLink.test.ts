import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryMailer } from "@/lib/email/memory";
import { createMemoryEmailLog } from "@/lib/email/memoryLog";
import { createLoggedEmailSender } from "@/lib/email/send";
import { CLASS_INVITE_SUBJECT } from "@/lib/email/templates/classInvite";
import { sendInviteLink, type InviteLinkDeps } from "./inviteLink";

const TOKEN = "AbC_-0123456789abcdefghijklmnopq";
const CLASS_ID = "00000000-0000-0000-0000-0000002050c1";
const USER_ID = "00000000-0000-4000-8000-0000000002a5";
const INPUT = { email: "nurse@school.edu", classId: CLASS_ID, token: TOKEN };

// A forged Host at production: the link must still be on SITE_URL (#304).
const FORGED = new Headers({ host: "evil.example", "x-forwarded-proto": "https" });
const PRODUCTION = { VERCEL_ENV: "production", SITE_URL: "https://learn.example" };

function deps(createError: { code?: string; status?: number } | null = null) {
  const mailer = createMemoryMailer();
  const log = createMemoryEmailLog();
  const d = {
    requestHeaders: FORGED,
    env: PRODUCTION,
    createUser: vi.fn(async () => ({ error: createError })),
    generateLink: vi.fn(async () => ({
      data: {
        properties: { hashed_token: "hash-205", email_otp: "123456" } as {
          hashed_token?: string;
          email_otp?: string;
        } | null,
        user: { id: USER_ID },
      },
      error: null as { code?: string; status?: number } | null,
    })),
    send: createLoggedEmailSender({ mailer, log }),
  } satisfies InviteLinkDeps;
  return { ...d, mailer, log };
}

function linkSent(d: ReturnType<typeof deps>): URL {
  const [message] = d.mailer.sent();
  expect(message).toBeDefined();
  return new URL(message!.text.match(/https:\/\/\S+\/auth\/confirm\?\S+/)![0]);
}

const logged = vi.spyOn(console, "error").mockImplementation(() => {});

beforeEach(() => {
  logged.mockClear();
});

describe("sendInviteLink", () => {
  it("creates the account with the invite in app_metadata, confirmed, and nothing else", async () => {
    const d = deps();
    await sendInviteLink(INPUT, d);
    expect(d.createUser).toHaveBeenCalledWith({
      email: "nurse@school.edu",
      email_confirm: true,
      app_metadata: { learn_invite: { class_id: CLASS_ID } },
    });
  });

  it("mails the class invite email from the app, kind class_invite, with the link and the code", async () => {
    const d = deps();
    await sendInviteLink(INPUT, d);
    expect(d.generateLink).toHaveBeenCalledExactlyOnceWith({
      type: "magiclink",
      email: "nurse@school.edu",
    });
    const [message] = d.mailer.sent();
    expect(message).toMatchObject({ to: "nurse@school.edu", subject: CLASS_INVITE_SUBJECT });
    expect(message!.text).toContain("123456");
    expect(d.log.rows()).toEqual([
      expect.objectContaining({ kind: "class_invite", profileId: USER_ID, status: "sent" }),
    ]);
  });

  it("sends a new student's link on to the student home, on the canonical origin", async () => {
    const d = deps();
    await sendInviteLink(INPUT, d);
    const link = linkSent(d);
    expect(link.origin).toBe("https://learn.example");
    expect(link.pathname).toBe("/auth/confirm");
    expect(link.searchParams.get("next")).toBe("/learn");
    expect(link.searchParams.get("token_hash")).toBe("hash-205");
    expect(link.searchParams.get("type")).toBe("email");
  });

  it("sends an existing account back to the invite, where it joins with one tap or is told it is an instructor", async () => {
    const d = deps({ code: "email_exists", status: 422 });
    await sendInviteLink(INPUT, d);
    expect(linkSent(d).searchParams.get("next")).toBe(`/c/${TOKEN}`);
    expect(logged).not.toHaveBeenCalled();
  });

  it("sends nothing when the account could not be created for any other reason, and logs it without the address", async () => {
    const d = deps({ code: "unexpected_failure", status: 500 });
    await sendInviteLink(INPUT, d);
    expect(d.generateLink).not.toHaveBeenCalled();
    expect(d.mailer.sent()).toHaveLength(0);
    expect(logged).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(logged.mock.calls)).not.toContain("nurse@school.edu");
  });

  it("logs a failed link without the address, and sends nothing", async () => {
    const d = deps();
    d.generateLink.mockResolvedValueOnce({
      data: { properties: null, user: { id: USER_ID } },
      error: { code: "unexpected_failure", status: 500 },
    });
    await sendInviteLink(INPUT, d);
    expect(d.mailer.sent()).toHaveLength(0);
    expect(logged).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(logged.mock.calls)).not.toContain("nurse@school.edu");
  });

  it("never throws: a thrown client error is logged, because it runs after the response", async () => {
    const d = deps();
    d.createUser.mockRejectedValueOnce(new Error("network down"));
    await expect(sendInviteLink(INPUT, d)).resolves.toBeUndefined();
    expect(logged).toHaveBeenCalledTimes(1);
  });
});
