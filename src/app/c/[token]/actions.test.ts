import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SIGN_IN_EMAIL_ERROR } from "@/lib/auth/signInForm";
import {
  SIGN_IN_ADDRESS_LIMITS,
  SIGN_IN_INVITE_LIMIT,
  SIGN_IN_LIMITS,
  SIGN_IN_RATE_LIMITED,
  SIGN_IN_UNAVAILABLE,
  takeSignInAttempt,
} from "@/lib/auth/signInRateLimit";
import type { MemoryRateLimitStore } from "@/lib/rateLimit/testing/memoryStore";
import { RateLimitUnavailableError } from "@/lib/rateLimit/store";
import { EmailError, type EmailMessage } from "@/lib/email";
import { CLASS_INVITE_SUBJECT } from "@/lib/email/templates/classInvite";
import { WELCOME_SUBJECT } from "@/lib/email/templates/welcome";
import { ceilingAlertPayload } from "@/lib/observability/ceilingAlert";

// #159: a ceiling refusal is reported to Sentry. Mocked so the exact payload can be read back.
const { captureMessage, flush } = vi.hoisted(() => ({
  captureMessage: vi.fn(),
  flush: vi.fn(async () => true),
}));
vi.mock("@sentry/nextjs", () => ({ captureMessage, flush }));

// #159: no test may inherit a real SENTRY_DSN from the shell; the ones that need one stub it.
beforeEach(() => {
  vi.stubEnv("SENTRY_DSN", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

/**
 * The invite's Server Functions are wiring: the per-IP and per-recipient limits of #139/#157, the
 * per-class budget a valid token earns (#217), the token check, and handing the account work to
 * `after()`. What is pinned here is that wiring, and
 * that no answer says whether an address has an account or which way a token failed.
 */

const TOKEN = "AbC_-0123456789abcdefghijklmnopq";
const CLASS_ID = "00000000-0000-4000-8000-0000000000c1";
const OTHER_TOKEN = "ZyX_-9876543210zyxwvutsrqponmlkj";
const OTHER_CLASS_ID = "00000000-0000-4000-8000-0000000000c2";

const requestHeaders = new Headers({
  "x-vercel-id": "iad1::test",
  "x-vercel-forwarded-for": "203.0.113.1",
  origin: "https://learn.example",
});
vi.mock("next/headers", () => ({ headers: async () => requestHeaders }));

const redirected = vi.fn();
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    redirected(to);
    throw new Error(`redirect:${to}`);
  },
}));

const scheduled: (() => Promise<void> | void)[] = [];
vi.mock("next/server", () => ({ after: (task: () => Promise<void>) => scheduled.push(task) }));

type Reply = { data: unknown; error: { code?: string } | null };
let resolveReply: Reply;
const rpc = vi.fn(async (name: string) => (name === "resolve_class_invite" ? resolveReply : null));
const NEW_USER_ID = "00000000-0000-4000-8000-0000000000a1";
type Created = { data?: { user: { id: string } | null }; error: { code?: string } | null };
const createUser = vi.fn(async (): Promise<Created> => ({
  data: { user: { id: NEW_USER_ID } },
  error: null,
}));
const signInWithOtp = vi.fn(async () => ({ error: null }));
const TOKEN_HASH = "0123456789abcdef0123456789abcdef0123456789abcdef01234567";
const generateLink = vi.fn(async () => ({
  data: { properties: { hashed_token: TOKEN_HASH, email_otp: "246810" }, user: { id: "user-360" } },
  error: null,
}));
// #358: the new account's name, written by the service role on the id createUser returned.
const profileEq = vi.fn<(column: string, value: string) => Promise<{ error: null }>>(async () => ({
  error: null,
}));
const profileUpdate = vi.fn<(values: Record<string, unknown>) => { eq: typeof profileEq }>(() => ({
  eq: profileEq,
}));
const serviceFrom = vi.fn<(table: string) => { update: typeof profileUpdate }>(() => ({
  update: profileUpdate,
}));
vi.mock("@/lib/supabase/service", () => ({
  createSupabaseServiceClient: () => ({
    rpc,
    from: serviceFrom,
    auth: { admin: { createUser, generateLink }, signInWithOtp },
  }),
}));

// #360: the welcome email goes through the app mailer, never a Supabase Auth email.
const send = vi.fn<(message: EmailMessage) => Promise<{ id: string }>>(async () => ({
  id: "m-1",
}));
vi.mock("@/lib/email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/email")>()),
  getMailer: () => ({ send }),
}));
// #684: every send is logged through `sendLoggedEmail`; here the log is the in-memory one.
vi.mock("@/lib/supabase/emailLog", async () => {
  const { createMemoryEmailLog } = await import("@/lib/email/memoryLog");
  return { createEmailLogStore: () => createMemoryEmailLog() };
});

let viewer: Record<string, unknown>;
const joinRpc = vi.fn(async () => ({ data: "joined" as unknown, error: null }));
// The cookie client the password sign-up signs in on, and joins an existing account through.
const signInWithPassword = vi.fn(async () => ({ error: null as { code?: string } | null }));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({ rpc: joinRpc, auth: { signInWithPassword } }),
}));
vi.mock("@/lib/classes/viewer", () => ({ readViewer: async () => viewer }));

// #234: the limiter counts in Postgres; here it counts in the in-memory fake, shared by every call.
vi.mock("@/lib/rateLimit/postgresStore", async () => {
  const { createMemoryRateLimitStore } = await import("@/lib/rateLimit/testing/memoryStore");
  const store = createMemoryRateLimitStore();
  return { sharedRateLimitStore: () => store };
});
const rateLimitStore = (
  await import("@/lib/rateLimit/postgresStore")
).sharedRateLimitStore() as MemoryRateLimitStore;

const { requestInviteLink, joinInvitedClass, signUpWithPassword } = await import("./actions");

function emailForm(email: string): FormData {
  const form = new FormData();
  form.set("email", email);
  return form;
}

let caller = 1;
let recipient = 0;
function newRecipient(): string {
  recipient += 1;
  return `student${recipient}@school.edu`;
}

const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
vi.spyOn(console, "error").mockImplementation(() => {});

beforeEach(() => {
  vi.clearAllMocks();
  rateLimitStore.failWith(null);
  scheduled.length = 0;
  caller += 1;
  requestHeaders.set("x-vercel-forwarded-for", `203.0.113.${caller}`);
  resolveReply = { data: [{ class_id: CLASS_ID, class_name: "NUR 310" }], error: null };
  viewer = { status: "signed_in", supabase: { rpc: joinRpc }, role: "student" };
});

async function runScheduled(): Promise<void> {
  for (const task of scheduled) await task();
}

describe("requestInviteLink", () => {
  it("checks the token with the caller's address, then sends after the response", async () => {
    const email = newRecipient();
    expect(await requestInviteLink(TOKEN, { status: "idle" }, emailForm(email))).toEqual({
      status: "sent",
      email,
    });
    expect(rpc).toHaveBeenCalledWith("resolve_class_invite", {
      token: TOKEN,
      client_key: `203.0.113.${caller}`,
    });
    // Nothing touched an account before the answer went back.
    expect(createUser).not.toHaveBeenCalled();
    await runScheduled();
    expect(createUser).toHaveBeenCalledWith({
      email,
      email_confirm: true,
      app_metadata: { learn_invite: { class_id: CLASS_ID } },
    });
    // #686: the admin API makes the token and sends nothing; the app mailer sends the email.
    expect(generateLink).toHaveBeenCalledWith({ type: "magiclink", email });
    expect(signInWithOtp).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(1);
    const message = send.mock.calls[0]![0];
    expect(message.to).toBe(email);
    expect(message.subject).toBe(CLASS_INVITE_SUBJECT);
    expect(message.text).toContain(
      `https://learn.example/auth/confirm?next=%2Flearn&token_hash=${TOKEN_HASH}&type=email`,
    );
    expect(message.text).toContain("246810");
  });

  it("answers an address that already has an account exactly as a new one", async () => {
    createUser.mockResolvedValueOnce({ error: { code: "email_exists" } });
    const email = newRecipient();
    const answer = await requestInviteLink(TOKEN, { status: "idle" }, emailForm(email));
    expect(answer).toEqual({ status: "sent", email });
    await runScheduled();
    expect(send.mock.calls[0]![0].text).toContain(
      `https://learn.example/auth/confirm?next=%2Fc%2F${TOKEN}&token_hash=${TOKEN_HASH}&type=email`,
    );
  });

  it("gives an unknown, rotated and malformed token one answer, each after asking the database", async () => {
    resolveReply = { data: [], error: null };
    const unknown = await requestInviteLink(TOKEN, { status: "idle" }, emailForm(newRecipient()));
    const malformed = await requestInviteLink(
      "../../etc",
      { status: "idle" },
      emailForm(newRecipient()),
    );
    expect(unknown).toEqual({ status: "invalid" });
    expect(malformed).toEqual(unknown);
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(scheduled).toHaveLength(0);
  });

  it("refuses a bad address before anything is counted or looked up", async () => {
    expect(await requestInviteLink(TOKEN, { status: "idle" }, emailForm("nope"))).toEqual({
      status: "error",
      error: SIGN_IN_EMAIL_ERROR,
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("lets sixty students behind one campus address each get a link through a valid invite (#217)", async () => {
    for (let student = 0; student < 60; student += 1) {
      const email = newRecipient();
      expect(await requestInviteLink(TOKEN, { status: "idle" }, emailForm(email))).toEqual({
        status: "sent",
        email,
      });
    }
    expect(scheduled).toHaveLength(60);
  });

  it("refuses a valid invite past its per-class ceiling, with the sign-in wording", async () => {
    for (let i = 0; i < SIGN_IN_INVITE_LIMIT.attempts; i += 1) {
      await requestInviteLink(TOKEN, { status: "idle" }, emailForm(newRecipient()));
    }
    scheduled.length = 0;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const recipient = newRecipient();
    const over = await requestInviteLink(TOKEN, { status: "idle" }, emailForm(recipient));
    expect(over).toEqual({ status: "error", error: SIGN_IN_RATE_LIMITED });
    expect(scheduled).toHaveLength(0);
    // Said out loud, with the class to rotate, and never the address.
    expect(warn).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).toContain("classId");
    expect(logged).not.toContain(recipient);
    warn.mockRestore();
  });

  it("answers sent past one address's ceiling, and tells Sentry after the response without the address (#159)", async () => {
    vi.stubEnv("SENTRY_DSN", "https://0123456789abcdef0123456789abcdef@o0.ingest.us.sentry.io/0");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { perCaller, overall } = SIGN_IN_ADDRESS_LIMITS;
    const target = newRecipient();
    for (let call = 0; call < overall.attempts; call += 1) {
      if (call % perCaller.attempts === 0) {
        caller += 1;
        requestHeaders.set("x-vercel-forwarded-for", `203.0.113.${caller}`);
      }
      await requestInviteLink(TOKEN, { status: "idle" }, emailForm(target));
    }
    await runScheduled();
    scheduled.length = 0;
    expect(warn).not.toHaveBeenCalled();

    caller += 1;
    const ip = `203.0.113.${caller}`;
    requestHeaders.set("x-vercel-forwarded-for", ip);
    const form = emailForm(target);
    expect(await requestInviteLink(TOKEN, { status: "idle" }, form)).toEqual({
      status: "sent",
      email: target,
    });
    expect(warn).toHaveBeenCalledTimes(1);
    // Nothing reaches Sentry until the response has gone: the alert is the only task scheduled.
    expect(captureMessage).not.toHaveBeenCalled();
    expect(scheduled).toHaveLength(1);
    await runScheduled();
    expect(captureMessage.mock.calls).toEqual([ceilingAlertPayload("link")]);
    expect(flush).toHaveBeenCalledTimes(1);

    // The control: the refused request carried the address and the IP, so their absence counts.
    const [local, domain] = target.split("@");
    const input = JSON.stringify([...form.entries(), ...requestHeaders.entries()]);
    for (const secret of [target, local, domain, ip]) expect(input).toContain(secret);
    const payload = JSON.stringify([captureMessage.mock.calls, flush.mock.calls]);
    for (const secret of [target, local, domain, ip, CLASS_ID, TOKEN]) {
      expect(payload).not.toContain(secret);
    }
    warn.mockRestore();
  });

  it("gives another class from the same address a ceiling of its own", async () => {
    for (let i = 0; i <= SIGN_IN_INVITE_LIMIT.attempts; i += 1) {
      await requestInviteLink(TOKEN, { status: "idle" }, emailForm(newRecipient()));
    }
    resolveReply = { data: [{ class_id: OTHER_CLASS_ID, class_name: "NUR 320" }], error: null };
    const email = newRecipient();
    expect(await requestInviteLink(OTHER_TOKEN, { status: "idle" }, emailForm(email))).toEqual({
      status: "sent",
      email,
    });
  });

  it.each([
    ["an unknown or rotated token", TOKEN, { data: [], error: null }],
    ["a malformed token", "../../etc", { data: [], error: null }],
    [
      "an address that has guessed too many tokens",
      TOKEN,
      { data: null, error: { code: "PT429" } },
    ],
    ["a database that cannot answer", TOKEN, { data: null, error: { code: "XX000" } }],
  ] as const)("limits %s to the per-IP budget exactly as before", async (_label, token, reply) => {
    resolveReply = reply;
    const first = await requestInviteLink(token, { status: "idle" }, emailForm(newRecipient()));
    for (let i = 1; i < SIGN_IN_LIMITS.email.attempts; i += 1) {
      expect(await requestInviteLink(token, { status: "idle" }, emailForm(newRecipient()))).toEqual(
        first,
      );
    }
    expect(first.status).not.toBe("sent");
    const over = await requestInviteLink(token, { status: "idle" }, emailForm(newRecipient()));
    expect(over).toEqual({ status: "error", error: SIGN_IN_RATE_LIMITED });
    expect(scheduled).toHaveLength(0);
  });

  it("does not let a burst of valid invites spend plain sign-in's per-IP budget", async () => {
    for (let student = 0; student < 60; student += 1) {
      await requestInviteLink(TOKEN, { status: "idle" }, emailForm(newRecipient()));
    }
    for (let i = 0; i < SIGN_IN_LIMITS.email.attempts; i += 1) {
      expect(await takeSignInAttempt(requestHeaders, "email")).toEqual({ ok: true });
    }
    expect((await takeSignInAttempt(requestHeaders, "email")).ok).toBe(false);
  });

  it("gives no larger budget once the token stops resolving", async () => {
    // A student shares the link, the instructor rotates it: the holder falls back to per-IP.
    for (let i = 0; i < 40; i += 1) {
      await requestInviteLink(TOKEN, { status: "idle" }, emailForm(newRecipient()));
    }
    resolveReply = { data: [], error: null };
    for (let i = 0; i < SIGN_IN_LIMITS.email.attempts; i += 1) {
      expect(await requestInviteLink(TOKEN, { status: "idle" }, emailForm(newRecipient()))).toEqual(
        { status: "invalid" },
      );
    }
    expect(await requestInviteLink(TOKEN, { status: "idle" }, emailForm(newRecipient()))).toEqual({
      status: "error",
      error: SIGN_IN_RATE_LIMITED,
    });
  });

  it("lets a class through even after someone on its network spent the per-IP budget on bad tokens", async () => {
    resolveReply = { data: [], error: null };
    for (let i = 0; i <= SIGN_IN_LIMITS.email.attempts; i += 1) {
      await requestInviteLink(TOKEN, { status: "idle" }, emailForm(newRecipient()));
    }
    resolveReply = { data: [{ class_id: CLASS_ID, class_name: "NUR 310" }], error: null };
    const email = newRecipient();
    expect(await requestInviteLink(TOKEN, { status: "idle" }, emailForm(email))).toEqual({
      status: "sent",
      email,
    });
  });

  it("stops mailing one address after its per-caller budget, silently", async () => {
    const email = newRecipient();
    for (let i = 0; i < SIGN_IN_ADDRESS_LIMITS.perCaller.attempts; i += 1) {
      await requestInviteLink(TOKEN, { status: "idle" }, emailForm(email));
    }
    scheduled.length = 0;
    expect(await requestInviteLink(TOKEN, { status: "idle" }, emailForm(email))).toEqual({
      status: "sent",
      email,
    });
    expect(scheduled).toHaveLength(0);
  });

  it("says so when the address has guessed too many tokens", async () => {
    resolveReply = { data: null, error: { code: "PT429" } };
    const answer = await requestInviteLink(TOKEN, { status: "idle" }, emailForm(newRecipient()));
    expect(answer.status).toBe("error");
  });
});

describe("signUpWithPassword", () => {
  function signUpForm(
    email: string,
    password = "correct horse",
    displayName = "  Ana   Reyes ",
  ): FormData {
    const form = emailForm(email);
    form.set("password", password);
    form.set("displayName", displayName);
    return form;
  }
  const idle = { status: "idle" } as const;

  it("creates the account in the class, signs in, and goes straight to the student home", async () => {
    const email = newRecipient();
    await expect(signUpWithPassword(TOKEN, idle, signUpForm(email))).rejects.toThrow(
      "redirect:/learn",
    );
    expect(createUser).toHaveBeenCalledWith({
      email,
      password: "correct horse",
      email_confirm: true,
      app_metadata: { learn_invite: { class_id: CLASS_ID }, learn_email_unconfirmed: true },
    });
    // #358: the cleaned name, on the new account's row and no other.
    expect(serviceFrom).toHaveBeenCalledWith("profiles");
    expect(profileUpdate).toHaveBeenCalledWith({ display_name: "Ana Reyes" });
    expect(profileEq).toHaveBeenCalledWith("id", NEW_USER_ID);
    expect(signInWithPassword).toHaveBeenCalledWith({ email, password: "correct horse" });
    // The welcome email follows the answer; it never came before it.
    expect(generateLink).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    await runScheduled();
    // The admin API makes the link and sends nothing; the app mailer sends the welcome email.
    expect(generateLink).toHaveBeenCalledWith({ type: "magiclink", email });
    expect(signInWithOtp).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(1);
    const message = send.mock.calls[0]![0];
    expect(message.to).toBe(email);
    expect(message.subject).toBe(WELCOME_SUBJECT);
    expect(message.text).toContain("you are in your class");
    expect(message.text).toContain(
      `https://learn.example/auth/confirm?next=%2Flearn&token_hash=${TOKEN_HASH}&type=email`,
    );
  });

  it("still lets the student in when the welcome email cannot be sent", async () => {
    send.mockRejectedValueOnce(new EmailError("config", "RESEND_API_KEY is not set."));
    const email = newRecipient();
    await expect(signUpWithPassword(TOKEN, idle, signUpForm(email))).rejects.toThrow(
      "redirect:/learn",
    );
    // The send runs after the answer and swallows its own failure: nothing reaches `after()`.
    await expect(runScheduled()).resolves.toBeUndefined();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("still answers a sign-up that could not sign in here when the admin API fails too", async () => {
    signInWithPassword.mockResolvedValueOnce({ error: { code: "unexpected_failure" } });
    generateLink.mockRejectedValueOnce(new Error("network"));
    expect(await signUpWithPassword(TOKEN, idle, signUpForm(newRecipient()))).toEqual({
      status: "created_signed_out",
    });
    await expect(runScheduled()).resolves.toBeUndefined();
    expect(send).not.toHaveBeenCalled();
  });

  it("signs an existing account in with its own password, joins, and sends no email", async () => {
    createUser.mockResolvedValueOnce({ error: { code: "email_exists" } });
    await expect(signUpWithPassword(TOKEN, idle, signUpForm(newRecipient()))).rejects.toThrow(
      "redirect:/learn",
    );
    expect(joinRpc).toHaveBeenCalledWith("join_class", { token: TOKEN });
    expect(scheduled).toHaveLength(0);
    // Their account is theirs: a name typed on someone's invite never renames it.
    expect(profileUpdate).not.toHaveBeenCalled();
  });

  it("asks for a name before anything is counted or looked up", async () => {
    for (const name of ["", "   ", "\u0000\u202e", "x".repeat(81)]) {
      expect(
        await signUpWithPassword(TOKEN, idle, signUpForm(newRecipient(), "correct horse", name)),
      ).toMatchObject({ status: "error", field: "displayName" });
    }
    const missing = signUpForm(newRecipient());
    missing.delete("displayName");
    expect(await signUpWithPassword(TOKEN, idle, missing)).toEqual({
      status: "error",
      error: "Enter your name.",
      field: "displayName",
    });
    expect(rpc).not.toHaveBeenCalled();
    expect(createUser).not.toHaveBeenCalled();
  });

  it("sends an existing instructor back to the invite page, which tells them so", async () => {
    createUser.mockResolvedValueOnce({ error: { code: "email_exists" } });
    joinRpc.mockResolvedValueOnce({ data: "instructor", error: null });
    await expect(signUpWithPassword(TOKEN, idle, signUpForm(newRecipient()))).rejects.toThrow(
      `redirect:/c/${TOKEN}`,
    );
  });

  it("says the address has an account when the password is not its own, and changes nothing", async () => {
    createUser.mockResolvedValueOnce({ error: { code: "email_exists" } });
    signInWithPassword.mockResolvedValueOnce({ error: { code: "invalid_credentials" } });
    const email = newRecipient();
    expect(await signUpWithPassword(TOKEN, idle, signUpForm(email))).toEqual({
      status: "exists",
      email,
    });
    expect(joinRpc).not.toHaveBeenCalled();
    expect(scheduled).toHaveLength(0);
  });

  it("refuses a short password and a bad address before anything is counted or looked up", async () => {
    expect(
      await signUpWithPassword(TOKEN, idle, signUpForm(newRecipient(), "short")),
    ).toMatchObject({ status: "error", field: "password" });
    expect(await signUpWithPassword(TOKEN, idle, signUpForm("nope"))).toEqual({
      status: "error",
      error: SIGN_IN_EMAIL_ERROR,
      field: "email",
    });
    expect(rpc).not.toHaveBeenCalled();
    expect(createUser).not.toHaveBeenCalled();
  });

  it("creates nothing for a token that does not resolve", async () => {
    resolveReply = { data: [], error: null };
    expect(await signUpWithPassword(TOKEN, idle, signUpForm(newRecipient()))).toEqual({
      status: "invalid",
    });
    expect(createUser).not.toHaveBeenCalled();
  });

  it("stops one caller trying passwords at one address after five, without touching the account", async () => {
    const email = newRecipient();
    createUser.mockResolvedValue({ error: { code: "email_exists" } });
    signInWithPassword.mockResolvedValue({ error: { code: "invalid_credentials" } });
    for (let i = 0; i < 5; i += 1) {
      await signUpWithPassword(TOKEN, idle, signUpForm(email, `guess number ${i}`));
    }
    createUser.mockClear();
    expect(await signUpWithPassword(TOKEN, idle, signUpForm(email))).toMatchObject({
      status: "error",
      error: expect.stringMatching(/Too many tries with a password/),
    });
    expect(createUser).not.toHaveBeenCalled();
    createUser.mockReset();
    createUser.mockResolvedValue({ data: { user: { id: NEW_USER_ID } }, error: null });
    signInWithPassword.mockReset();
    signInWithPassword.mockResolvedValue({ error: null });
  });

  it("lets sixty students behind one campus address each join through a valid invite", async () => {
    for (let student = 0; student < 60; student += 1) {
      await expect(signUpWithPassword(TOKEN, idle, signUpForm(newRecipient()))).rejects.toThrow(
        "redirect:/learn",
      );
    }
    expect(createUser).toHaveBeenCalledTimes(60);
  });

  it("refuses everything when the shared rate limiter cannot answer", async () => {
    rateLimitStore.failWith(new RateLimitUnavailableError("PGRST301"));
    expect(await signUpWithPassword(TOKEN, idle, signUpForm(newRecipient()))).toMatchObject({
      status: "error",
      error: SIGN_IN_UNAVAILABLE,
    });
    expect(createUser).not.toHaveBeenCalled();
  });
});

describe("joinInvitedClass", () => {
  it("joins a signed-in account and sends it to the student home", async () => {
    await expect(joinInvitedClass(TOKEN)).rejects.toThrow("redirect:/learn");
    expect(joinRpc).toHaveBeenCalledWith("join_class", { token: TOKEN });
  });

  it("tells an instructor they already are one, and changes nothing", async () => {
    joinRpc.mockResolvedValueOnce({ data: "instructor", error: null });
    expect(await joinInvitedClass(TOKEN)).toEqual({ status: "instructor" });
  });

  it("answers a token that stopped working as invalid", async () => {
    joinRpc.mockResolvedValueOnce({ data: "invalid", error: null });
    expect(await joinInvitedClass(TOKEN)).toEqual({ status: "invalid" });
  });

  it("sends a visitor who is not signed in back to the invite", async () => {
    viewer = { status: "signed_out" };
    await expect(joinInvitedClass(TOKEN)).rejects.toThrow(`redirect:/c/${TOKEN}`);
    expect(joinRpc).not.toHaveBeenCalled();
  });
});

describe("requestInviteLink when the shared rate limiter cannot answer (#234)", () => {
  it("refuses a valid token's request, creates no account and sends nothing", async () => {
    rateLimitStore.failWith(new RateLimitUnavailableError("PGRST301"));
    const result = await requestInviteLink(TOKEN, { status: "idle" }, emailForm(newRecipient()));
    expect(result).toEqual({ status: "error", error: SIGN_IN_UNAVAILABLE });
    expect(scheduled).toHaveLength(0);
    expect(createUser).not.toHaveBeenCalled();
    // Not a rate limit, so not logged as a link used too hard: the log keys on the refusal's wording.
    expect(warned).not.toHaveBeenCalled();
  });

  it("refuses an unknown token's request the same way, before saying the token is wrong", async () => {
    resolveReply = { data: [], error: null };
    rateLimitStore.failWith(new RateLimitUnavailableError("PGRST301"));
    const result = await requestInviteLink(TOKEN, { status: "idle" }, emailForm(newRecipient()));
    expect(result).toEqual({ status: "error", error: SIGN_IN_UNAVAILABLE });
  });
});
