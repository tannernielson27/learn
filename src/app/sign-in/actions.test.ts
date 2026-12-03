import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEMO_UNAVAILABLE } from "@/lib/auth/demoAccount";
import { SIGN_IN_EMAIL_ERROR } from "@/lib/auth/signInForm";
import {
  SIGN_IN_ADDRESS_LIMITS,
  SIGN_IN_LIMITS,
  SIGN_IN_RATE_LIMITED,
  SIGN_IN_UNAVAILABLE,
} from "@/lib/auth/signInRateLimit";
import type { MemoryRateLimitStore } from "@/lib/rateLimit/testing/memoryStore";
import { RateLimitUnavailableError } from "@/lib/rateLimit/store";
import { EmailError, type EmailMessage } from "@/lib/email";
import { MAGIC_LINK_SUBJECT } from "@/lib/email/templates/magicLink";
import { PASSWORD_RESET_SUBJECT } from "@/lib/email/templates/passwordReset";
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
const SENTRY_DSN = "https://0123456789abcdef0123456789abcdef@o0.ingest.us.sentry.io/0";

/**
 * The Server Functions are thin: they read the request, count it against the three limits and
 * hand the rest to src/lib. What is worth pinning here is that wiring — that each path counts
 * against its own limit before it reaches Supabase, and that a normal sign-in is untouched.
 *
 * The other thing pinned here is what #139 turns on: the result the caller sees must not say
 * whether an address has an account. So most of these tests assert not what one path returns but
 * that two paths return the same thing — and the counters are checked through `generateLink`,
 * which is the only place a refusal shows at all.
 */

const requestHeaders = new Headers({
  // Stamped by Vercel, so the limiter reads the address (see signInRateLimit.ts).
  "x-vercel-id": "iad1::test",
  "x-vercel-forwarded-for": "203.0.113.42",
  origin: "https://learn.example",
});

vi.mock("next/headers", () => ({ headers: async () => requestHeaders }));

// #304: the link must use the same canonical origin as a class invite, never the request's.
vi.mock("@/lib/http/siteOrigin", () => ({
  canonicalSiteOrigin: () => "https://canonical.example",
}));

// #686: the email is made and sent after the answer. Started at once here, so a test can count
// what reached Supabase straight away, and awaited with `settle()` where it reads the outcome.
const scheduled: Promise<unknown>[] = [];
vi.mock("next/server", () => ({
  after: (task: () => Promise<unknown>) => {
    scheduled.push(task());
  },
}));
async function settle(): Promise<void> {
  await Promise.all(scheduled.splice(0));
}

const redirected = vi.fn();
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    redirected(to);
    throw new Error(`redirect:${to}`);
  },
}));

type OtpError = { status?: number; code?: string; message?: string };
const signInWithOtp = vi.fn(async () => ({ error: null as OtpError | null }));
const signInWithPassword = vi.fn(async () => ({ error: null as unknown }));
const verifyOtp = vi.fn(async () => ({ error: null as OtpError | null }));
const getClaims = vi.fn(async () => ({ data: { claims: { sub: "user-1", app_metadata: {} } } }));
// The signed-in account's own profile row: where a sign-in with nowhere asked for lands (#363),
// and which welcome to resend. An instructor unless a test says otherwise.
let profileRole: string | null = "instructor";
const profileMaybeSingle = vi.fn(async () => ({
  data: { role: profileRole } as { role: string | null } | null,
  error: null as { code: string } | null,
}));
const profileFrom = vi.fn<
  (table: string) => {
    select: () => { eq: () => { maybeSingle: typeof profileMaybeSingle } };
  }
>(() => ({
  select: () => ({ eq: () => ({ maybeSingle: profileMaybeSingle }) }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    auth: { signInWithOtp, signInWithPassword, verifyOtp, getClaims },
    from: profileFrom,
  }),
}));

// #360: the banner's resend makes the link with the admin API and sends it through the app mailer.
type LinkError = { status?: number; code?: string };
const generateLink = vi.fn<
  (params: { type: string; email: string }) => Promise<{
    data: { properties: { hashed_token: string; email_otp: string }; user: { id: string } } | null;
    error: LinkError | null;
  }>
>(async () => ({
  data: { properties: { hashed_token: "hash-360", email_otp: "135790" }, user: { id: "user-1" } },
  error: null,
}));
/** #686: the sign-in and reset emails ask for a recovery token; the welcome asks for a magic link. */
function linksMade(type = "recovery"): number {
  return generateLink.mock.calls.filter(([params]) => params.type === type).length;
}
vi.mock("@/lib/supabase/service", () => ({
  createSupabaseServiceClient: () => ({ auth: { admin: { generateLink } } }),
}));
const send = vi.fn<(message: EmailMessage) => Promise<{ id: string }>>(async () => ({
  id: "m-1",
}));
vi.mock("@/lib/email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/email")>()),
  getMailer: () => ({ send }),
}));
// #684: every send is logged through `sendLoggedEmail`; here the log is the in-memory one.
// #686: and can be broken, to show an auth email still goes when the log is down.
let logStoreBroken = false;
vi.mock("@/lib/supabase/emailLog", async () => {
  const { createMemoryEmailLog } = await import("@/lib/email/memoryLog");
  return {
    createEmailLogStore: () =>
      logStoreBroken
        ? {
            start: async () => {
              throw new Error("log_email_send: 08006");
            },
            finish: async () => {},
          }
        : createMemoryEmailLog(),
  };
});

// #234: the limiter counts in Postgres; here it counts in the in-memory fake, shared by every call.
vi.mock("@/lib/rateLimit/postgresStore", async () => {
  const { createMemoryRateLimitStore } = await import("@/lib/rateLimit/testing/memoryStore");
  const store = createMemoryRateLimitStore();
  return { sharedRateLimitStore: () => store };
});
const rateLimitStore = (
  await import("@/lib/rateLimit/postgresStore")
).sharedRateLimitStore() as MemoryRateLimitStore;

const {
  requestPasswordReset,
  requestSignInLink,
  resendConfirmation,
  signInAsDemo,
  signInWithEmailPassword,
  verifySignInCode,
} = await import("./actions");

function emailForm(email: string): FormData {
  const form = new FormData();
  form.set("email", email);
  form.set("next", "/author");
  return form;
}

/** A fresh caller per test: the limiter's counters live for the module's lifetime. */
let caller = 0;
function fromNewAddress(): void {
  caller += 1;
  requestHeaders.set("x-vercel-forwarded-for", `203.0.113.${caller}`);
}

/** And a fresh recipient, for the same reason: the per-address budget is module-wide too. */
let recipient = 0;
function newRecipient(): string {
  recipient += 1;
  return `nurse${recipient}@school.edu`;
}

/** The action logs every Supabase failure and nothing else. Silenced, asserted where it matters. */
const logged = vi.spyOn(console, "error").mockImplementation(() => {});
/** And warns, address-free, when the deployment-wide ceiling refuses. */
const warned = vi.spyOn(console, "warn").mockImplementation(() => {});

let inbox = "";

beforeEach(() => {
  vi.clearAllMocks();
  scheduled.length = 0;
  logStoreBroken = false;
  rateLimitStore.failWith(null);
  fromNewAddress();
  inbox = newRecipient();
});

describe("requestSignInLink", () => {
  it("asks Supabase for a token, after the answer, when the address is under the limit", async () => {
    const result = await requestSignInLink({ status: "idle" }, emailForm(inbox));
    expect(result).toEqual({ status: "sent", email: inbox });
    expect(linksMade()).toBe(1);
  });

  it("asks for a recovery token, which makes no account for an unknown address (#139, #686)", async () => {
    await requestSignInLink({ status: "idle" }, emailForm(inbox));
    expect(generateLink).toHaveBeenCalledExactlyOnceWith({ type: "recovery", email: inbox });
    expect(signInWithOtp).not.toHaveBeenCalled();
  });

  it("sends the app's sign-in email: the link on the canonical origin (#304) and the code", async () => {
    await requestSignInLink({ status: "idle" }, emailForm(inbox));
    await settle();
    expect(send).toHaveBeenCalledTimes(1);
    const message = send.mock.calls[0]![0];
    expect(message.to).toBe(inbox);
    expect(message.subject).toBe(MAGIC_LINK_SUBJECT);
    expect(message.text).toContain(
      "https://canonical.example/auth/confirm?next=%2Fauthor&token_hash=hash-360&type=email",
    );
    expect(message.text).toContain("135790");
  });

  it("still sends when the email log cannot be written (#686)", async () => {
    logStoreBroken = true;
    await requestSignInLink({ status: "idle" }, emailForm(inbox));
    await settle();
    expect(send).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(logged.mock.calls)).not.toContain(inbox);
  });

  it("refuses past the email limit, and never reaches Supabase once it has", async () => {
    // A recipient per call, so it is the caller's budget of 30 being spent and not one inbox's.
    for (let call = 0; call < SIGN_IN_LIMITS.email.attempts; call += 1) {
      const to = newRecipient();
      const result = await requestSignInLink({ status: "idle" }, emailForm(to));
      expect(result).toEqual({ status: "sent", email: to });
    }
    expect(linksMade()).toBe(SIGN_IN_LIMITS.email.attempts);

    const refused = await requestSignInLink({ status: "idle" }, emailForm(newRecipient()));
    expect(refused).toEqual({ status: "error", error: SIGN_IN_RATE_LIMITED });
    expect(linksMade()).toBe(SIGN_IN_LIMITS.email.attempts);
  });

  it("spends nothing on an address that never gets past the form", async () => {
    for (let call = 0; call < SIGN_IN_LIMITS.email.attempts + 5; call += 1) {
      const result = await requestSignInLink({ status: "idle" }, emailForm("not-an-email"));
      expect(result).toEqual({ status: "error", error: SIGN_IN_EMAIL_ERROR });
    }
    const result = await requestSignInLink({ status: "idle" }, emailForm(inbox));
    expect(result).toEqual({ status: "sent", email: inbox });
  });
});

/**
 * #139. Each of these compares two paths rather than asserting one, because the property being
 * defended is that the caller cannot tell them apart.
 */
describe("requestSignInLink does not say which addresses have accounts", () => {
  /**
   * Every answer Supabase can give, and one it cannot: the caller must not tell them apart, so
   * the test does not name the cases either — it asserts they all come back the same.
   */
  const supabaseAnswers = [
    ["a link really sent", null],
    ["an address with no account", { status: 404, code: "user_not_found" }],
    ["the same, from a GoTrue that answers without a code", { status: 404, code: undefined }],
    ["a code nobody has seen before", { status: 422, code: "user_not_found_v2" }],
    ["Supabase's own limit", { status: 429, code: "over_request_rate_limit" }],
    ["an outage", { status: 500, code: "unexpected_failure" }],
  ] as const;

  it.each(supabaseAnswers)("answers %s exactly as every other", async (_name, error) => {
    const to = newRecipient();
    if (error) generateLink.mockResolvedValueOnce({ data: null, error: { ...error } });
    const result = await requestSignInLink({ status: "idle" }, emailForm(to));
    expect(result).toEqual({ status: "sent", email: to });
    // Every one of them reached Supabase, so they are alike in work done as well as in answer.
    expect(linksMade()).toBe(1);
    await settle();
  });

  it("answers before any of it happens: the token and the email follow the answer", async () => {
    let release: () => void = () => {};
    generateLink.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ data: null, error: { status: 404, code: "user_not_found" } });
        }),
    );
    const result = await requestSignInLink({ status: "idle" }, emailForm(inbox));
    expect(result).toEqual({ status: "sent", email: inbox });
    release();
    await settle();
    expect(send).not.toHaveBeenCalled();
  });

  it("holds even if GoTrue renames the no-account code, because nothing reads it", async () => {
    // `AuthError.code` is typed `ErrorCode | (string & {})`, so a rename would compile and a
    // function that recognised the old name would quietly stop recognising it. Nothing in the
    // answer recognises anything, so there is nothing to go stale.
    const known = await requestSignInLink({ status: "idle" }, emailForm(inbox));
    const stranger = newRecipient();
    generateLink.mockResolvedValueOnce({
      data: null,
      error: { status: 400, code: "renamed_one_day" },
    });
    const unknown = await requestSignInLink({ status: "idle" }, emailForm(stranger));
    expect({ ...unknown, email: "" }).toEqual({ ...known, email: "" });
  });

  it("sends nothing to an address with no account", async () => {
    generateLink.mockResolvedValueOnce({
      data: null,
      error: { status: 404, code: "user_not_found" },
    });
    await requestSignInLink({ status: "idle" }, emailForm(inbox));
    await settle();
    expect(send).not.toHaveBeenCalled();
  });

  it("logs every Supabase failure with its status and code, and never the address", async () => {
    generateLink.mockResolvedValueOnce({
      data: null,
      error: { status: 500, code: "unexpected_failure" },
    });
    await requestSignInLink({ status: "idle" }, emailForm(inbox));
    await settle();

    expect(logged).toHaveBeenCalledTimes(1);
    const line = JSON.stringify(logged.mock.calls[0]);
    expect(line).toContain("unexpected_failure");
    expect(line).toContain("500");
    expect(line).not.toContain(inbox);
  });

  it("writes nothing to the log when the link really was sent", async () => {
    await requestSignInLink({ status: "idle" }, emailForm(inbox));
    await settle();
    expect(logged).not.toHaveBeenCalled();
    expect(warned).not.toHaveBeenCalled();
  });
});

/**
 * The lockout half of #139, found in review. One caller must not be able to stop a named person
 * signing in, and the ceiling that does bound a distributed flood must be visible to an operator
 * without naming who is under it.
 */
describe("requestSignInLink limits the caller and the address separately", () => {
  it("stops one caller past its budget for one address, and says nothing about it", async () => {
    const accepted = await requestSignInLink({ status: "idle" }, emailForm(inbox));
    for (let call = 1; call < SIGN_IN_ADDRESS_LIMITS.perCaller.attempts; call += 1) {
      await requestSignInLink({ status: "idle" }, emailForm(inbox));
    }
    expect(linksMade()).toBe(SIGN_IN_ADDRESS_LIMITS.perCaller.attempts);

    const refused = await requestSignInLink({ status: "idle" }, emailForm(inbox));
    expect(refused).toEqual(accepted);
    expect(refused).toEqual({ status: "sent", email: inbox });
    // Refused means refused: Supabase was not asked again.
    expect(linksMade()).toBe(SIGN_IN_ADDRESS_LIMITS.perCaller.attempts);
    // And silently: nothing is logged for the ordinary case of a caller repeating itself.
    expect(warned).not.toHaveBeenCalled();
  });

  it("does not let that caller lock the address's owner out", async () => {
    // The whole reason the budget is keyed on the pair. Spend it many times over from one
    // caller, then ask from somewhere else, the way the owner would.
    for (let call = 0; call < SIGN_IN_ADDRESS_LIMITS.overall.attempts * 3; call += 1) {
      await requestSignInLink({ status: "idle" }, emailForm(inbox));
    }
    expect(linksMade()).toBe(SIGN_IN_ADDRESS_LIMITS.perCaller.attempts);

    fromNewAddress();
    await requestSignInLink({ status: "idle" }, emailForm(inbox));
    expect(linksMade()).toBe(SIGN_IN_ADDRESS_LIMITS.perCaller.attempts + 1);
    expect(warned).not.toHaveBeenCalled();
  });

  it("counts one address however it was capitalised or padded", async () => {
    const shouted = ` ${inbox.toUpperCase()} `;
    for (let call = 0; call < SIGN_IN_ADDRESS_LIMITS.perCaller.attempts; call += 1) {
      await requestSignInLink({ status: "idle" }, emailForm(call % 2 === 0 ? inbox : shouted));
    }
    expect(linksMade()).toBe(SIGN_IN_ADDRESS_LIMITS.perCaller.attempts);

    expect(await requestSignInLink({ status: "idle" }, emailForm(shouted))).toEqual({
      status: "sent",
      email: inbox,
    });
    expect(linksMade()).toBe(SIGN_IN_ADDRESS_LIMITS.perCaller.attempts);
  });

  it("holds the ceiling against a flood spread over callers, and logs it without the address", async () => {
    vi.stubEnv("SENTRY_DSN", SENTRY_DSN);
    const { perCaller, overall } = SIGN_IN_ADDRESS_LIMITS;
    for (let call = 0; call < overall.attempts; call += 1) {
      if (call % perCaller.attempts === 0) fromNewAddress();
      expect(await requestSignInLink({ status: "idle" }, emailForm(inbox))).toEqual({
        status: "sent",
        email: inbox,
      });
    }
    expect(linksMade()).toBe(overall.attempts);
    expect(warned).not.toHaveBeenCalled();

    // One more caller: the ceiling holds, and the answer is still a send.
    fromNewAddress();
    expect(await requestSignInLink({ status: "idle" }, emailForm(inbox))).toEqual({
      status: "sent",
      email: inbox,
    });
    expect(linksMade()).toBe(overall.attempts);

    // Visible to an operator as a count, and to nobody as a name.
    expect(warned).toHaveBeenCalledTimes(1);
    const line = JSON.stringify(warned.mock.calls[0]);
    expect(line).toMatch(/ceilingRefusals/);
    expect(line).not.toContain(inbox);
    expect(line).not.toContain(inbox.split("@")[0]);

    // #159: and to Sentry as one fixed warning that names the path and nothing else. The control
    // is what the refused request carried: it holds the address and the caller's IP, so their
    // absence from the payload means something. A Sentry call that echoed any of it fails here.
    await vi.waitFor(() => expect(flush).toHaveBeenCalledTimes(1));
    expect(captureMessage).toHaveBeenCalledTimes(1);
    expect(captureMessage).toHaveBeenCalledWith(...ceilingAlertPayload("link"));
    const [local, domain] = inbox.split("@");
    const ip = requestHeaders.get("x-vercel-forwarded-for") ?? "";
    const input = JSON.stringify([...emailForm(inbox).entries(), ...requestHeaders.entries()]);
    for (const secret of [inbox, local, domain, ip]) expect(input).toContain(secret);
    const payload = JSON.stringify([captureMessage.mock.calls, flush.mock.calls]);
    for (const secret of [inbox, local, domain, ip, "user-1"]) {
      expect(payload).not.toContain(secret);
    }
  });
});

describe("requestPasswordReset (#686)", () => {
  function resetForm(email: string, next = "/account/password?next=%2Fauthor"): FormData {
    const form = new FormData();
    form.set("email", email);
    form.set("next", next);
    return form;
  }

  it("sends the app's reset email, landing on choosing a password, on the canonical origin", async () => {
    const result = await requestPasswordReset({ status: "idle" }, resetForm(inbox));
    expect(result).toEqual({ status: "sent", email: inbox });
    expect(generateLink).toHaveBeenCalledExactlyOnceWith({ type: "recovery", email: inbox });
    await settle();
    const message = send.mock.calls[0]![0];
    expect(message.subject).toBe(PASSWORD_RESET_SUBJECT);
    expect(message.text).toContain(
      "https://canonical.example/auth/confirm?next=%2Faccount%2Fpassword%3Fnext%3D%252Fauthor&token_hash=hash-360&type=email",
    );
    expect(message.text).toContain("135790");
  });

  it("lands on choosing a password even when next names somewhere else", async () => {
    await requestPasswordReset({ status: "idle" }, resetForm(inbox, "/learn"));
    await settle();
    expect(send.mock.calls[0]![0].text).toContain(
      "next=%2Faccount%2Fpassword%3Fnext%3D%252Flearn&",
    );
  });

  it("answers an address with no account exactly as one with, and sends it nothing", async () => {
    const known = await requestPasswordReset({ status: "idle" }, resetForm(inbox));
    await settle();
    const stranger = newRecipient();
    generateLink.mockResolvedValueOnce({
      data: null,
      error: { status: 404, code: "user_not_found" },
    });
    const unknown = await requestPasswordReset({ status: "idle" }, resetForm(stranger));
    await settle();
    expect({ ...unknown, email: "" }).toEqual({ ...known, email: "" });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("spends the same per-IP budget as the emailed link", async () => {
    for (let call = 0; call < SIGN_IN_LIMITS.email.attempts; call += 1) {
      const to = newRecipient();
      const form = call % 2 === 0 ? resetForm(to) : emailForm(to);
      const action = call % 2 === 0 ? requestPasswordReset : requestSignInLink;
      expect(await action({ status: "idle" }, form)).toEqual({ status: "sent", email: to });
    }
    expect(await requestPasswordReset({ status: "idle" }, resetForm(newRecipient()))).toEqual({
      status: "error",
      error: SIGN_IN_RATE_LIMITED,
    });
    expect(linksMade()).toBe(SIGN_IN_LIMITS.email.attempts);
  });

  it("shares one address's budget with the emailed link, silently", async () => {
    for (let call = 0; call < SIGN_IN_ADDRESS_LIMITS.perCaller.attempts; call += 1) {
      await requestSignInLink({ status: "idle" }, emailForm(inbox));
    }
    expect(await requestPasswordReset({ status: "idle" }, resetForm(inbox))).toEqual({
      status: "sent",
      email: inbox,
    });
    expect(linksMade()).toBe(SIGN_IN_ADDRESS_LIMITS.perCaller.attempts);
  });

  it("refuses a bad address before anything is counted", async () => {
    expect(await requestPasswordReset({ status: "idle" }, resetForm("nope"))).toEqual({
      status: "error",
      error: SIGN_IN_EMAIL_ERROR,
    });
    expect(linksMade()).toBe(0);
  });
});

describe("signInAsDemo", () => {
  const demoEnv = { DEMO_ACCOUNT_EMAIL: "demo@learn.test", DEMO_ACCOUNT_PASSWORD: "learn-demo" };

  it("signs in and follows the safe next when the address is under the limit", async () => {
    vi.stubEnv("DEMO_ACCOUNT_EMAIL", demoEnv.DEMO_ACCOUNT_EMAIL);
    vi.stubEnv("DEMO_ACCOUNT_PASSWORD", demoEnv.DEMO_ACCOUNT_PASSWORD);
    const form = new FormData();
    form.set("next", "/author");

    await expect(signInAsDemo({ status: "idle" }, form)).rejects.toThrow("redirect:/author");
    expect(signInWithPassword).toHaveBeenCalledTimes(1);
    vi.unstubAllEnvs();
  });

  it("refuses past the demo limit, on its own budget, without reaching Supabase", async () => {
    vi.stubEnv("DEMO_ACCOUNT_EMAIL", demoEnv.DEMO_ACCOUNT_EMAIL);
    vi.stubEnv("DEMO_ACCOUNT_PASSWORD", demoEnv.DEMO_ACCOUNT_PASSWORD);
    const form = new FormData();
    form.set("next", "/author");

    for (let call = 0; call < SIGN_IN_LIMITS.demo.attempts; call += 1) {
      await expect(signInAsDemo({ status: "idle" }, form)).rejects.toThrow("redirect:/author");
    }
    expect(signInWithPassword).toHaveBeenCalledTimes(SIGN_IN_LIMITS.demo.attempts);

    expect(await signInAsDemo({ status: "idle" }, form)).toEqual({
      status: "error",
      error: SIGN_IN_RATE_LIMITED,
    });
    expect(signInWithPassword).toHaveBeenCalledTimes(SIGN_IN_LIMITS.demo.attempts);

    // The demo budget is spent; the email path from the same address still works.
    const link = await requestSignInLink({ status: "idle" }, emailForm(inbox));
    expect(link).toEqual({ status: "sent", email: inbox });
    vi.unstubAllEnvs();
  });

  it("still refuses a forged post when the demo is not configured", async () => {
    const form = new FormData();
    expect(await signInAsDemo({ status: "idle" }, form)).toEqual({
      status: "error",
      error: DEMO_UNAVAILABLE,
    });
    expect(signInWithPassword).not.toHaveBeenCalled();
  });
});

describe("when the shared rate limiter cannot answer (#234)", () => {
  it("refuses the emailed link and never reaches Supabase", async () => {
    rateLimitStore.failWith(new RateLimitUnavailableError("PGRST301"));
    const result = await requestSignInLink({ status: "idle" }, emailForm(inbox));
    expect(result).toEqual({ status: "error", error: SIGN_IN_UNAVAILABLE });
    expect(linksMade()).toBe(0);
  });

  it("refuses the demo button and never reaches Supabase", async () => {
    vi.stubEnv("DEMO_ACCOUNT_EMAIL", "demo@learn.test");
    vi.stubEnv("DEMO_ACCOUNT_PASSWORD", "learn-demo");
    rateLimitStore.failWith(new RateLimitUnavailableError("PGRST301"));
    const form = new FormData();
    form.set("next", "/author");
    expect(await signInAsDemo({ status: "idle" }, form)).toEqual({
      status: "error",
      error: SIGN_IN_UNAVAILABLE,
    });
    expect(signInWithPassword).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });

  it("does not send once the caller is counted, and answers as if it had", async () => {
    // The per-IP count answers; the store then fails on the address. Not sent, and the answer is
    // the same `sent` every other silent refusal gets.
    const realHit = rateLimitStore.hit.bind(rateLimitStore);
    let calls = 0;
    const hit = vi.spyOn(rateLimitStore, "hit").mockImplementation(async (...args) => {
      calls += 1;
      if (calls > 1) throw new RateLimitUnavailableError("PGRST301");
      return realHit(...args);
    });
    const result = await requestSignInLink({ status: "idle" }, emailForm(inbox));
    expect(result).toEqual({ status: "sent", email: inbox });
    expect(linksMade()).toBe(0);
    hit.mockRestore();
  });
});

describe("verifySignInCode (#306)", () => {
  function codeForm(email: string, code: string): FormData {
    const form = new FormData();
    form.set("email", email);
    form.set("code", code);
    form.set("next", "/c/tok");
    return form;
  }

  it("signs in on this device with the code and follows next", async () => {
    await expect(verifySignInCode({ status: "idle" }, codeForm(inbox, "123456"))).rejects.toThrow(
      "redirect:/c/tok",
    );
    expect(verifyOtp).toHaveBeenCalledWith({ email: inbox, token: "123456", type: "email" });
  });

  it("answers a wrong code and an address with no account the same way", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    verifyOtp.mockResolvedValueOnce({ error: { status: 403, code: "otp_expired" } });
    const wrong = await verifySignInCode({ status: "idle" }, codeForm(inbox, "000000"));
    verifyOtp.mockResolvedValueOnce({ error: { status: 400, code: "otp_disabled" } });
    const noAccount = await verifySignInCode(
      { status: "idle" },
      codeForm(newRecipient(), "111111"),
    );
    expect(wrong).toEqual(noAccount);
    expect(wrong.status).toBe("error");
  });

  it("stops one caller guessing at one address after three tries, without asking Supabase", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    verifyOtp.mockResolvedValue({ error: { status: 403, code: "otp_expired" } });
    for (let i = 0; i < 3; i += 1) {
      await verifySignInCode({ status: "idle" }, codeForm(inbox, `10000${i}`));
    }
    verifyOtp.mockClear();
    const refused = await verifySignInCode({ status: "idle" }, codeForm(inbox, "999999"));
    expect(refused).toMatchObject({
      status: "error",
      error: expect.stringMatching(/Too many tries/),
    });
    expect(verifyOtp).not.toHaveBeenCalled();
    verifyOtp.mockReset();
    verifyOtp.mockResolvedValue({ error: null });
  });
});

describe("signInWithEmailPassword", () => {
  function passwordForm(email: string, password: string): FormData {
    const form = emailForm(email);
    form.set("password", password);
    form.set("next", "/learn");
    return form;
  }

  it("signs in on this device and follows next", async () => {
    await expect(
      signInWithEmailPassword({ status: "idle" }, passwordForm(inbox, "correct horse")),
    ).rejects.toThrow("redirect:/learn");
    expect(signInWithPassword).toHaveBeenCalledWith({ email: inbox, password: "correct horse" });
  });

  it("answers a wrong password and an address with no account the same way, on the password", async () => {
    signInWithPassword.mockResolvedValue({ error: { status: 400, code: "invalid_credentials" } });
    const wrong = await signInWithEmailPassword(
      { status: "idle" },
      passwordForm(inbox, "wrong horse"),
    );
    const noAccount = await signInWithEmailPassword(
      { status: "idle" },
      passwordForm(newRecipient(), "wrong horse"),
    );
    expect(wrong).toEqual(noAccount);
    expect(wrong).toMatchObject({ status: "error", field: "password" });
    signInWithPassword.mockReset();
    signInWithPassword.mockResolvedValue({ error: null });
  });

  it("puts a malformed address on the email field, and asks Supabase nothing", async () => {
    const result = await signInWithEmailPassword(
      { status: "idle" },
      passwordForm("not-an-address", "correct horse"),
    );
    expect(result).toEqual({ status: "error", error: SIGN_IN_EMAIL_ERROR, field: "email" });
    expect(signInWithPassword).not.toHaveBeenCalled();
  });

  it("stops one caller guessing at one address after five tries, without asking Supabase", async () => {
    signInWithPassword.mockResolvedValue({ error: { status: 400, code: "invalid_credentials" } });
    for (let i = 0; i < 5; i += 1) {
      await signInWithEmailPassword({ status: "idle" }, passwordForm(inbox, `guess number ${i}`));
    }
    signInWithPassword.mockClear();
    const refused = await signInWithEmailPassword(
      { status: "idle" },
      passwordForm(inbox, "correct horse"),
    );
    expect(refused).toMatchObject({
      status: "error",
      error: expect.stringMatching(/Too many tries with a password/),
    });
    expect(signInWithPassword).not.toHaveBeenCalled();
    signInWithPassword.mockReset();
    signInWithPassword.mockResolvedValue({ error: null });
  });
});

describe("resendConfirmation (#360)", () => {
  beforeEach(() => {
    profileRole = "student";
  });
  afterEach(() => {
    profileRole = "instructor";
  });

  function signedInAs(email: string, unconfirmed: boolean): void {
    getClaims.mockResolvedValueOnce({
      data: {
        claims: {
          sub: "user-1",
          email,
          app_metadata: unconfirmed ? { learn_email_unconfirmed: true } : {},
        },
      },
    } as never);
  }

  it("sends the welcome email again to the session's own address, on the canonical origin", async () => {
    signedInAs(inbox, true);
    expect(await resendConfirmation()).toEqual({ status: "sent" });
    expect(generateLink).toHaveBeenCalledWith({ type: "magiclink", email: inbox });
    expect(linksMade()).toBe(0);
    const message = send.mock.calls[0]![0];
    expect(message.to).toBe(inbox);
    expect(message.subject).toBe(WELCOME_SUBJECT);
    expect(message.text).toContain(
      "https://canonical.example/auth/confirm?next=%2Flearn&token_hash=hash-360&type=email",
    );
  });

  it.each([
    ["instructor", "/author", "create a class"],
    ["admin", "/author", "create a class"],
    ["student", "/learn", "you are in your class"],
    [null, "/welcome", "join your class"],
  ])("sends a %s their own welcome, landing on %s", async (role, home, said) => {
    profileRole = role;
    signedInAs(inbox, true);
    expect(await resendConfirmation()).toEqual({ status: "sent" });
    const message = send.mock.calls[0]![0];
    expect(message.text).toContain(`next=${encodeURIComponent(home)}&`);
    expect(message.text).toContain(said);
  });

  it("falls back to the wording that claims nothing when the role cannot be read", async () => {
    profileMaybeSingle.mockResolvedValueOnce({ data: null, error: { code: "08006" } });
    signedInAs(inbox, true);
    expect(await resendConfirmation()).toEqual({ status: "sent" });
    const message = send.mock.calls[0]![0];
    expect(message.text).toContain("next=%2Fwelcome&");
    expect(message.text).not.toContain("you are in your class");
  });

  it("sends nothing to an account that has confirmed, or to nobody", async () => {
    signedInAs(inbox, false);
    expect(await resendConfirmation()).toEqual({ status: "sent" });
    getClaims.mockResolvedValueOnce({ data: null } as never);
    expect(await resendConfirmation()).toEqual({ status: "sent" });
    expect(generateLink).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("answers sent when the mailer fails, so the banner can be pressed again", async () => {
    signedInAs(inbox, true);
    send.mockRejectedValueOnce(new EmailError("unavailable", "Resend answered 503."));
    expect(await resendConfirmation()).toEqual({ status: "sent" });
    expect(send).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(logged.mock.calls)).not.toContain(inbox);
  });

  it("stops mailing one address after its per-caller budget, silently", async () => {
    for (let i = 0; i < SIGN_IN_ADDRESS_LIMITS.perCaller.attempts; i += 1) {
      signedInAs(inbox, true);
      await resendConfirmation();
    }
    signedInAs(inbox, true);
    expect(await resendConfirmation()).toEqual({ status: "sent" });
    expect(send).toHaveBeenCalledTimes(SIGN_IN_ADDRESS_LIMITS.perCaller.attempts);
  });
});
