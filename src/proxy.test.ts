/**
 * ADR 0003 / #146: the proxy is where the gallery is closed on production, because it runs
 * before anything renders. `scripts/gallery-closed.mjs` is the check that settles the guarantee,
 * since it reads a real response off a real build; this is the fast version of the same
 * questions, plus the two properties that script cannot see: that no session work happens on the
 * way, and that the matcher still covers the gallery at all.
 */
import { NextRequest, NextResponse } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const updateSession = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/proxy", () => ({ updateSession }));
const isDeviceActive = vi.hoisted(() => vi.fn());
vi.mock("@/lib/deviceGate/store", () => ({ createGateStore: () => ({ isDeviceActive }) }));

import { config, proxy } from "./proxy";
import { SESSION_COOKIE, STAGING_HOST } from "@/lib/deviceGate/config";
import { SESSION_MATCHER } from "@/lib/deviceGate/sessionPaths";
import { signToken } from "@/lib/deviceGate/token";
import { looksSignedIn } from "@/lib/auth/sessionCookie";
// Next's own reading of `config.matcher`: the build's parser and the runtime's route matcher.
// Both are exported at runtime but left out of Next's type declarations, hence the casts.
import * as pageStaticInfo from "next/dist/build/analysis/get-page-static-info";
import * as middlewareConfig from "next/dist/build/segment-config/middleware/middleware-config";
import { getMiddlewareRouteMatcher } from "next/dist/shared/lib/router/utils/middleware-route-matcher";

type NextMatchers = Parameters<typeof getMiddlewareRouteMatcher>[0];
const { getMiddlewareMatchers } = pageStaticInfo as unknown as {
  getMiddlewareMatchers: (matcher: unknown, nextConfig: object) => NextMatchers;
};
const { MiddlewareConfigInputSchema } = middlewareConfig as unknown as {
  MiddlewareConfigInputSchema: { parse: (config: unknown) => { matcher?: unknown } };
};

const FORBIDDEN = ["answerKey", "correctOptionId", "rationale", "scoring", "maxPoints"];

const request = (pathname: string) => new NextRequest(new URL(pathname, "https://learn.test"));

describe("the proxy closes the gallery on production", () => {
  const saved = process.env.VERCEL_ENV;

  beforeEach(() => {
    updateSession.mockReset();
  });

  afterEach(() => {
    if (saved === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = saved;
  });

  const GALLERY_PATHS = [
    "/gallery",
    "/gallery/live",
    "/gallery/case-study",
    "/gallery/items/multiple_choice",
    "/gallery/items/multiple_choice/",
    // A route nobody has written yet is closed by the same prefix, which is the point of gating
    // on the path rather than on a list.
    "/gallery/something-added-next-sprint",
  ];

  it.each(GALLERY_PATHS)("answers 404 for %s", async (pathname) => {
    process.env.VERCEL_ENV = "production";
    const response = await proxy(request(pathname));
    expect(response.status).toBe(404);
  });

  it("sends a body with nothing in it to leak", async () => {
    process.env.VERCEL_ENV = "production";
    const body = await (await proxy(request("/gallery/items/multiple_choice"))).text();
    for (const marker of FORBIDDEN)
      expect(body, `the 404 body names ${marker}`).not.toContain(marker);
    // Small enough that there is plainly no rendered page in it. The measured leak this replaced
    // was 21KB for this route.
    expect(body.length).toBeLessThan(100);
  });

  it("does no session work on the way, in either direction", async () => {
    process.env.VERCEL_ENV = "production";
    await proxy(request("/gallery"));
    expect(updateSession).not.toHaveBeenCalled();

    process.env.VERCEL_ENV = "preview";
    await proxy(request("/gallery"));
    expect(updateSession).not.toHaveBeenCalled();
  });

  it.each(["preview", "development"])("lets the gallery through on %s", async (vercelEnv) => {
    process.env.VERCEL_ENV = vercelEnv;
    expect((await proxy(request("/gallery/live"))).status).toBe(200);
  });

  it("lets the gallery through where the variable is absent", async () => {
    delete process.env.VERCEL_ENV;
    expect((await proxy(request("/gallery"))).status).toBe(200);
  });

  it("leaves everything outside the gallery to the session logic", async () => {
    process.env.VERCEL_ENV = "production";
    updateSession.mockResolvedValue({
      response: NextResponse.next(),
      signedIn: true,
      homeFor: async (target: string) => target,
    });
    for (const pathname of ["/", "/author", "/sign-in", "/play/abc", "/galleryish"]) {
      updateSession.mockClear();
      await proxy(request(pathname));
      expect(updateSession, `${pathname} was swallowed by the gallery gate`).toHaveBeenCalledOnce();
    }
  });
});

describe("the proxy matcher still covers the gallery", () => {
  // Next requires `matcher` to be a statically analysable constant, so this reads the value it
  // actually ships. Losing an entry here would take the gate off every gallery route silently —
  // the proxy docs call that out as the way proxy coverage disappears in a refactor.
  // The plain paths. The one object entry is the staging device gate, tested on its own below.
  const matcher = config.matcher.filter((entry): entry is string => typeof entry === "string");

  it("never runs on Stripe's webhook, which has no session and must not be redirected (#518)", () => {
    // Every entry is a fixed prefix; none is a catch-all and none is under /api.
    for (const entry of matcher) {
      expect(entry.startsWith("/api")).toBe(false);
      expect(entry.startsWith("/:")).toBe(false);
      expect(entry).not.toContain("(");
    }
  });

  it("names the gallery root and everything under it", () => {
    expect(matcher).toContain("/gallery");
    expect(matcher).toContain("/gallery/:path*");
  });

  it("still names the routes that need a session", () => {
    expect(matcher).toContain("/author/:path*");
    expect(matcher).toContain("/sign-in");
    expect(matcher).toContain("/auth/:path*");
  });

  it("refreshes the session on the student home and the class invite page (#205)", () => {
    expect(matcher).toContain("/learn");
    expect(matcher).toContain("/learn/:path*");
    expect(matcher).toContain("/c/:path*");
  });

  it("guards the account pages and refreshes their session (#358)", async () => {
    expect(matcher).toContain("/account");
    expect(matcher).toContain("/account/:path*");

    updateSession.mockResolvedValue({ response: NextResponse.next(), signedIn: false });
    const away = await proxy(request("/account"));
    expect(away.headers.get("location")).toBe("https://learn.test/sign-in?next=%2Faccount");
    // The password page keeps where it was going, as the page's own check never could.
    const password = await proxy(request("/account/password?next=%2Flearn"));
    expect(password.headers.get("location")).toBe(
      "https://learn.test/sign-in?next=%2Faccount%2Fpassword%3Fnext%3D%252Flearn",
    );
    updateSession.mockResolvedValue({ response: NextResponse.next(), signedIn: true });
    expect((await proxy(request("/account"))).headers.get("location")).toBeNull();
  });

  it("runs on sign-up and guards the welcome page (#361)", async () => {
    expect(matcher).toContain("/sign-up");
    expect(matcher).toContain("/welcome");

    updateSession.mockResolvedValue({ response: NextResponse.next(), signedIn: false });
    expect((await proxy(request("/sign-up"))).headers.get("location")).toBeNull();
    expect((await proxy(request("/welcome"))).headers.get("location")).toBe(
      "https://learn.test/sign-in?next=%2Fwelcome",
    );
  });

  // #710: an account Google has just made has not accepted the Terms. Until it has, every page
  // the proxy runs on sends it to the completion step; only /auth/* (the callback and the step
  // itself) is let through.
  it("holds a Google account that has not accepted the Terms on the completion step", async () => {
    updateSession.mockResolvedValue({
      response: NextResponse.next(),
      signedIn: true,
      pendingSignUp: true,
      homeFor: async (target: string) => target,
    });
    for (const pathname of ["/", "/author", "/learn", "/welcome", "/account", "/c/tok", "/w/tok"]) {
      expect((await proxy(request(pathname))).headers.get("location"), pathname).toBe(
        "https://learn.test/auth/finish",
      );
    }
    for (const pathname of ["/auth/finish", "/auth/callback"]) {
      expect((await proxy(request(pathname))).headers.get("location"), pathname).toBeNull();
    }
    // Once accepted, nothing is held.
    updateSession.mockResolvedValue({
      response: NextResponse.next(),
      signedIn: true,
      pendingSignUp: false,
      homeFor: async (target: string) => target,
    });
    expect((await proxy(request("/welcome"))).headers.get("location")).toBeNull();
  });

  // 2026-12 compute pass: the landing page and pricing are prerendered for a visitor and read no
  // session, so no plain entry names them; they come back only for a request with a Supabase
  // session cookie (tested below). The terms and the privacy policy never had the proxy.
  it("stays off the landing page, pricing, the terms and the privacy policy", () => {
    expect(matcher).not.toContain("/");
    expect(matcher).not.toContain("/pricing");
    for (const path of ["/pricing", "/terms", "/privacy"]) {
      expect(matcher.some((entry) => entry === path || path.startsWith(`${entry}/`))).toBe(false);
      expect(matcher.some((entry) => entry.startsWith(path))).toBe(false);
    }
  });

  it("runs on a workspace invitation and keeps its token out of every Referer", async () => {
    expect(matcher).toContain("/w/:path*");

    for (const signedIn of [false, true]) {
      updateSession.mockResolvedValue({ response: NextResponse.next(), signedIn });
      const response = await proxy(request("/w/AbC_-0123456789abcdefghijklmnopq"));
      // Never sent to sign-in: the colleague may have no account yet.
      expect(response.headers.get("location")).toBeNull();
      expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    }

    // Nowhere else: the rest of the site keeps the browser's default.
    updateSession.mockResolvedValue({ response: NextResponse.next(), signedIn: true });
    for (const pathname of ["/", "/author", "/c/AbC_-0123456789abcdefghijklmnopq", "/welcome"]) {
      expect((await proxy(request(pathname))).headers.get("referrer-policy"), pathname).toBeNull();
    }
  });

  it("keeps the token out of every Referer from a page it is sent through", async () => {
    // "Sign in to accept" is /sign-in?next=/w/<token>: the token is in that page's own address,
    // and in the address of any page the same `next` is carried on to.
    const token = "AbC_-0123456789abcdefghijklmnopq";
    const next = encodeURIComponent(`/w/${token}`);
    const nested = encodeURIComponent(`/account/password?next=${next}`);
    // A response of its own for each request: the header is set on the response handed over.
    updateSession.mockImplementation(async () => ({
      response: NextResponse.next(),
      signedIn: false,
    }));
    for (const pathname of [
      `/sign-in?next=${next}`,
      `/sign-up?next=${next}`,
      `/sign-in?error=1&next=${next}`,
      `/sign-in?next=${nested}`,
    ]) {
      const response = await proxy(request(pathname));
      expect(response.headers.get("location"), pathname).toBeNull();
      expect(response.headers.get("referrer-policy"), pathname).toBe("no-referrer");
    }

    // Sign-in with nowhere asked for, or somewhere else, keeps the browser's default.
    for (const pathname of [
      "/sign-in",
      "/sign-in?next=%2Fauthor",
      "/sign-in?next=%2Fwelcome",
      "/sign-in?next=%2Fc%2FAbC_-0123456789abcdefghijklmnopq",
      "/sign-up?role=teacher",
    ]) {
      expect((await proxy(request(pathname))).headers.get("referrer-policy"), pathname).toBeNull();
    }
  });

  it("runs on a beta pass and keeps its token out of every Referer, on the way there too", async () => {
    expect(matcher).toContain("/b/:path*");
    const token = "AbC_-0123456789abcdefghijklmnopq";
    const next = encodeURIComponent(`/b/${token}`);
    updateSession.mockImplementation(async () => ({
      response: NextResponse.next(),
      signedIn: false,
    }));
    for (const pathname of [
      `/b/${token}`,
      `/sign-in?next=${next}`,
      `/sign-up?role=teacher&next=${next}`,
    ]) {
      const response = await proxy(request(pathname));
      // Never sent to sign-in: the page itself says what a visitor can do.
      expect(response.headers.get("location"), pathname).toBeNull();
      expect(response.headers.get("referrer-policy"), pathname).toBe("no-referrer");
    }
  });
});

describe("a signed-in visit to sign-in goes to that person's own home in one redirect", () => {
  // What `updateSession` hands over: the default swapped for the role's home, anything else kept.
  const session = (home: string) => {
    const homeFor = vi.fn(async (target: string) => (target === "/author" ? home : target));
    updateSession.mockResolvedValue({ response: NextResponse.next(), signedIn: true, homeFor });
    return homeFor;
  };

  beforeEach(() => {
    updateSession.mockReset();
  });

  it.each([
    ["a student", "/learn"],
    ["an account with no role", "/welcome"],
    ["an author", "/author"],
  ])("sends %s straight to %s", async (_who, home) => {
    session(home);
    const response = await proxy(request("/sign-in"));
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(`https://learn.test${home}`);
  });

  it("still follows a next that was asked for", async () => {
    const homeFor = session("/learn");
    const response = await proxy(
      request("/sign-in?next=%2Faccount%2Fpassword%3Fnext%3D%252Flearn"),
    );
    expect(response.headers.get("location")).toBe(
      "https://learn.test/account/password?next=%2Flearn",
    );
    expect(homeFor).toHaveBeenCalledWith("/account/password?next=%2Flearn");
  });

  it("never follows a next that leaves the site", async () => {
    session("/learn");
    const response = await proxy(request("/sign-in?next=https%3A%2F%2Fevil.example"));
    expect(response.headers.get("location")).toBe("https://learn.test/learn");
  });

  it("asks for a home on no other request, signed in or out", async () => {
    const homeFor = session("/learn");
    for (const pathname of ["/", "/author", "/author/banks/1", "/learn", "/account", "/sign-up"]) {
      const response = await proxy(request(pathname));
      expect(response.headers.get("location"), pathname).toBeNull();
    }
    expect(homeFor).not.toHaveBeenCalled();

    updateSession.mockResolvedValue({ response: NextResponse.next(), signedIn: false, homeFor });
    expect((await proxy(request("/sign-in"))).headers.get("location")).toBeNull();
    expect((await proxy(request("/learn"))).headers.get("location")).toBe(
      "https://learn.test/sign-in?next=%2Flearn",
    );
    expect(homeFor).not.toHaveBeenCalled();
  });

  it("carries refreshed session cookies onto the redirect", async () => {
    const refreshed = NextResponse.next();
    refreshed.cookies.set("sb-session", "fresh");
    updateSession.mockResolvedValue({
      response: refreshed,
      signedIn: true,
      homeFor: async () => "/learn",
    });
    const response = await proxy(request("/sign-in"));
    expect(response.cookies.get("sb-session")?.value).toBe("fresh");
  });
});

describe("the staging device gate in the proxy (ADR 0017)", () => {
  const SECRET = "s".repeat(40);
  const saved = process.env.DEVICE_GATE_SECRET;

  beforeEach(() => {
    updateSession.mockReset();
    isDeviceActive.mockReset();
    process.env.DEVICE_GATE_SECRET = SECRET;
  });

  afterEach(() => {
    if (saved === undefined) delete process.env.DEVICE_GATE_SECRET;
    else process.env.DEVICE_GATE_SECRET = saved;
  });

  const staging = (pathname: string, init: { cookie?: string; accept?: string } = {}) => {
    const headers = new Headers({ host: STAGING_HOST, accept: init.accept ?? "text/html" });
    if (init.cookie) headers.set("cookie", init.cookie);
    return new NextRequest(new URL(pathname, `https://${STAGING_HOST}`), { headers });
  };

  const sessionFor = (deviceId: string) =>
    signToken({ k: "session", d: deviceId, exp: Math.floor(Date.now() / 1000) + 60 }, SECRET);

  it("keeps the session block of the matcher the same as SESSION_MATCHER", () => {
    const strings = config.matcher.filter((entry) => typeof entry === "string");
    expect(strings).toEqual([...SESSION_MATCHER]);
  });

  it("matches every path, /api included, but only on the staging host", () => {
    const gate = config.matcher.filter(
      (entry) => typeof entry !== "string" && entry.has[0]?.type === "host",
    );
    expect(gate).toEqual([
      {
        source: "/((?!_next/static/|_next/image(?:/|$)|favicon\\.ico$).*)",
        has: [{ type: "host", value: STAGING_HOST }],
      },
    ]);
  });

  it("sends a page load with no device to the gate page, with the way back", async () => {
    const response = await proxy(staging("/author/quizzes?tab=2"));
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      `https://${STAGING_HOST}/device-gate?next=${encodeURIComponent("/author/quizzes?tab=2")}`,
    );
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(updateSession).not.toHaveBeenCalled();
  });

  it("refuses an API call with no device, without a redirect", async () => {
    const response = await proxy(staging("/api/ai-import/start", { accept: "application/json" }));
    expect(response.status).toBe(401);
    expect(response.headers.get("location")).toBeNull();
  });

  it("lets a registered device through, and does session work only where it always did", async () => {
    const cookie = `${SESSION_COOKIE}=${await sessionFor("device-1")}`;
    isDeviceActive.mockResolvedValue(true);
    updateSession.mockResolvedValue({ response: NextResponse.next(), signedIn: false });

    const terms = await proxy(staging("/terms", { cookie }));
    expect(terms.status).toBe(200);
    expect(terms.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(updateSession).not.toHaveBeenCalled();

    // The landing page and pricing are still behind the gate on staging, and read no session.
    for (const path of ["/", "/pricing"]) {
      const page = await proxy(staging(path, { cookie }));
      expect(page.status, path).toBe(200);
      expect(page.headers.get("x-robots-tag"), path).toBe("noindex, nofollow");
    }
    expect(updateSession).not.toHaveBeenCalled();

    const signIn = await proxy(staging("/sign-in", { cookie }));
    expect(signIn.status).toBe(200);
    expect(updateSession).toHaveBeenCalledTimes(1);

    // With a Supabase session as well, they get the session work they got before #732.
    for (const path of ["/", "/pricing"]) {
      await proxy(staging(path, { cookie: `${cookie}; sb-abcdefghijkl-auth-token=x` }));
    }
    expect(updateSession).toHaveBeenCalledTimes(3);
    expect(isDeviceActive).toHaveBeenCalledWith("device-1");
  });

  it("still gates the landing page and pricing for a device with no session", async () => {
    for (const path of ["/", "/pricing"]) {
      const response = await proxy(staging(path));
      expect(response.status, path).toBe(307);
      const back = path === "/" ? "" : `?next=${encodeURIComponent(path)}`;
      expect(response.headers.get("location"), path).toBe(
        `https://${STAGING_HOST}/device-gate${back}`,
      );
    }
    const gate = config.matcher.find(
      (entry) => typeof entry !== "string" && entry.has[0]?.type === "host",
    );
    if (typeof gate !== "object") throw new Error("no staging gate entry");
    const source = new RegExp(`^${gate.source}$`);
    for (const path of ["/", "/pricing"]) expect(source.test(path), path).toBe(true);
  });

  it("locks a revoked device out", async () => {
    const cookie = `${SESSION_COOKIE}=${await sessionFor("device-1")}`;
    isDeviceActive.mockResolvedValue(false);
    const response = await proxy(staging("/", { cookie }));
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(`https://${STAGING_HOST}/device-gate`);
  });

  it("refuses everything on the staging host when the secret is missing", async () => {
    delete process.env.DEVICE_GATE_SECRET;
    const response = await proxy(staging("/device-gate"));
    expect(response.status).toBe(503);
  });

  it("does nothing on any other host", async () => {
    updateSession.mockResolvedValue({ response: NextResponse.next(), signedIn: false });
    const response = await proxy(request("/pricing"));
    expect(response.status).toBe(200);
    expect(response.headers.get("x-robots-tag")).toBeNull();
    expect(isDeviceActive).not.toHaveBeenCalled();
  });
});

// The landing page and pricing are prerendered (2026-12 compute pass). A request that carries a
// Supabase session cookie still reaches the proxy there, as every request did before #732, so a
// session is refreshed and an account with the Terms still to accept is sent to the completion
// step. A signed-out request never reaches it. The shipped config is run through Next's own
// parser and route matcher, the same code that decides at runtime whether the proxy is called.
describe("the proxy on the landing page and pricing, for a visitor with a session", () => {
  const SESSION = "sb-abcdefghijkl-auth-token=base64-eyJhY2Nlc3NfdG9rZW4iOiJ4In0";
  const CHUNKED = "sb-abcdefghijkl-auth-token.0=base64-eyJhY2N; sb-abcdefghijkl-auth-token.1=lc3M";

  const nextMatches = (() => {
    // The schema the build checks the config against: a `has` entry it refused would fail here.
    const input = MiddlewareConfigInputSchema.parse(config);
    const match = getMiddlewareRouteMatcher(getMiddlewareMatchers(input.matcher, {}));
    return (pathname: string, cookie?: string, host = "learnursing.app") =>
      match(pathname, { headers: cookie === undefined ? { host } : { host, cookie } } as never, {});
  })();

  beforeEach(() => {
    updateSession.mockReset();
  });

  it("has exactly two entries that need the session cookie, for / and /pricing alone", () => {
    const value = "(?:.*;)?\\s*sb-[^=;\\s]+-auth-token(?:\\.\\d+)?=\\s*[^;\\s].*";
    const conditional = config.matcher.filter(
      (entry) => typeof entry !== "string" && entry.has[0]?.type === "header",
    );
    expect(conditional).toEqual([
      { source: "/", has: [{ type: "header", key: "cookie", value }] },
      { source: "/pricing", has: [{ type: "header", key: "cookie", value }] },
    ]);
  });

  it("is not matched without a session cookie, so the pages stay static", () => {
    for (const path of ["/", "/pricing"]) {
      expect(nextMatches(path), path).toBe(false);
      for (const cookie of [
        "",
        "theme=dark",
        // The PKCE verifier is set before sign-in finishes; it is not a session.
        "sb-abcdefghijkl-auth-token-code-verifier=abc",
        "sb-abcdefghijkl-auth-token=",
        "sb-abcdefghijkl-auth-token=; theme=dark",
        "xsb-abcdefghijkl-auth-token=abc",
      ]) {
        expect(nextMatches(path, cookie), `${path} ${cookie}`).toBe(false);
      }
    }
  });

  it("is matched with a session cookie, whole or in chunks, anywhere in the header", () => {
    for (const path of ["/", "/pricing"]) {
      for (const cookie of [
        SESSION,
        CHUNKED,
        `theme=dark; ${SESSION}`,
        `theme=dark;${SESSION}; other=1`,
        "sb-abcdefghijkl-auth-token.1=x",
      ]) {
        expect(nextMatches(path, cookie), `${path} ${cookie}`).toBe(true);
      }
    }
    // Only those two paths: the cookie brings nothing else in.
    for (const path of ["/terms", "/privacy", "/pricing/x", "/api/landing-entry"]) {
      expect(nextMatches(path, SESSION), path).toBe(false);
    }
  });

  it("agrees with looksSignedIn, the browser's test for the same cookie", () => {
    for (const cookie of [
      SESSION,
      CHUNKED,
      `a=1; ${SESSION}`,
      "theme=dark",
      "sb-abcdefghijkl-auth-token-code-verifier=abc",
      "sb-abcdefghijkl-auth-token=",
    ]) {
      expect(nextMatches("/", cookie), cookie).toBe(looksSignedIn(cookie));
    }
  });

  it("sends an account with the Terms pending to the completion step, as before #732", async () => {
    const response = NextResponse.next();
    response.cookies.set("sb-abcdefghijkl-auth-token", "refreshed");
    updateSession.mockResolvedValue({
      response,
      signedIn: true,
      pendingSignUp: true,
      homeFor: async (target: string) => target,
    });
    for (const path of ["/", "/pricing"]) {
      updateSession.mockClear();
      const answer = await proxy(
        new NextRequest(new URL(path, "https://learn.test"), {
          headers: new Headers({ cookie: SESSION }),
        }),
      );
      expect(updateSession, path).toHaveBeenCalledOnce();
      expect(answer.status, path).toBe(307);
      expect(answer.headers.get("location"), path).toBe("https://learn.test/auth/finish");
      // The refreshed session goes out on the redirect.
      expect(answer.cookies.get("sb-abcdefghijkl-auth-token")?.value, path).toBe("refreshed");
    }
  });

  it("refreshes the session and lets an account that has accepted through", async () => {
    updateSession.mockResolvedValue({
      response: NextResponse.next(),
      signedIn: true,
      pendingSignUp: false,
      homeFor: async (target: string) => target,
    });
    for (const path of ["/", "/pricing"]) {
      updateSession.mockClear();
      const answer = await proxy(
        new NextRequest(new URL(path, "https://learn.test"), {
          headers: new Headers({ cookie: SESSION }),
        }),
      );
      expect(updateSession, path).toHaveBeenCalledOnce();
      expect(answer.status, path).toBe(200);
      expect(answer.headers.get("location"), path).toBeNull();
    }
  });
});
