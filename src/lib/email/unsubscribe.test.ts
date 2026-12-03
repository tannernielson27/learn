import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ONE_CLICK_UNSUBSCRIBE_PATH,
  UNSUBSCRIBE_PATH,
  UNSUBSCRIBE_TTL_SECONDS,
  createUnsubscribeLinker,
  readUnsubscribeSecret,
  signUnsubscribeToken,
  unsubscribeHeaders,
  verifyUnsubscribeToken,
} from "./unsubscribe";

const SECRET = "a".repeat(64);
const OTHER_SECRET = "b".repeat(64);
const USER = "00000000-0000-4000-8000-000000000707";
const NOW = new Date("2026-12-03T12:00:00Z");
const subject = { userId: USER, category: "assignment_reminders" as const };

function sign(now = NOW, secret = SECRET): string {
  return signUnsubscribeToken(subject, { secret, now });
}

function b64(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

afterEach(() => vi.restoreAllMocks());

describe("unsubscribe tokens (#707)", () => {
  it("verifies its own token: the account and the category", () => {
    expect(verifyUnsubscribeToken(sign(), { secret: SECRET, now: NOW })).toEqual({
      ok: true,
      ...subject,
    });
  });

  it("refuses a token signed with another secret", () => {
    expect(verifyUnsubscribeToken(sign(NOW, OTHER_SECRET), { secret: SECRET, now: NOW })).toEqual({
      ok: false,
    });
  });

  it("refuses a tampered payload: another account", () => {
    const [version, , signature] = sign().split(".");
    const forged = `${version}.${b64({ u: "00000000-0000-4000-8000-000000000999", c: "assignment_reminders", e: 9e9 })}.${signature}`;
    expect(verifyUnsubscribeToken(forged, { secret: SECRET, now: NOW })).toEqual({ ok: false });
  });

  it("refuses a tampered signature, a changed version and a malformed token", () => {
    const token = sign();
    const [version, payload, signature] = token.split(".") as [string, string, string];
    const flipped = `${signature.slice(0, -1)}${signature.endsWith("A") ? "B" : "A"}`;
    for (const bad of [
      `${version}.${payload}.${flipped}`,
      `v2.${payload}.${signature}`,
      `${version}.${payload}`,
      `${token}.extra`,
      `${version}.${payload}.${signature}=`,
      "",
      "x".repeat(600),
      42,
      null,
    ]) {
      expect(verifyUnsubscribeToken(bad, { secret: SECRET, now: NOW })).toEqual({ ok: false });
    }
  });

  it("refuses an expired token, and accepts one a moment before it expires", () => {
    const token = sign();
    const justBefore = new Date(NOW.getTime() + (UNSUBSCRIBE_TTL_SECONDS - 1) * 1000);
    const atExpiry = new Date(NOW.getTime() + UNSUBSCRIBE_TTL_SECONDS * 1000);
    expect(verifyUnsubscribeToken(token, { secret: SECRET, now: justBefore }).ok).toBe(true);
    expect(verifyUnsubscribeToken(token, { secret: SECRET, now: atExpiry })).toEqual({ ok: false });
  });

  it("refuses a correctly signed token for a category that has no switch", async () => {
    const { createHmac } = await import("node:crypto");
    const forge = (claims: unknown) => {
      const signed = `v1.${b64(claims)}`;
      return `${signed}.${createHmac("sha256", SECRET).update(signed).digest("base64url")}`;
    };
    const later = 2e9;
    expect(
      verifyUnsubscribeToken(forge({ u: USER, c: "billing", e: later }), {
        secret: SECRET,
        now: NOW,
      }),
    ).toEqual({ ok: false });
    expect(
      verifyUnsubscribeToken(forge({ u: "not-a-uuid", c: "assignment_reminders", e: later }), {
        secret: SECRET,
        now: NOW,
      }),
    ).toEqual({ ok: false });
    expect(
      verifyUnsubscribeToken(forge({ u: USER, c: "assignment_reminders", e: "soon" }), {
        secret: SECRET,
        now: NOW,
      }),
    ).toEqual({ ok: false });
    expect(verifyUnsubscribeToken(forge(null), { secret: SECRET, now: NOW })).toEqual({
      ok: false,
    });
    const notJson = `v1.${Buffer.from("{nope").toString("base64url")}`;
    const signedNotJson = `${notJson}.${createHmac("sha256", SECRET).update(notJson).digest("base64url")}`;
    expect(verifyUnsubscribeToken(signedNotJson, { secret: SECRET, now: NOW })).toEqual({
      ok: false,
    });
  });
});

describe("readUnsubscribeSecret", () => {
  it("fails closed on a missing or short secret", () => {
    expect(readUnsubscribeSecret(undefined)).toBeNull();
    expect(readUnsubscribeSecret("")).toBeNull();
    expect(readUnsubscribeSecret("short")).toBeNull();
    expect(readUnsubscribeSecret(` ${SECRET} `)).toBe(SECRET);
  });
});

describe("createUnsubscribeLinker", () => {
  it("builds both addresses on the origin, with the same token", () => {
    const link = createUnsubscribeLinker({
      secret: SECRET,
      origin: "https://learnursing.app/",
      now: () => NOW,
    })(USER, "assignment_reminders");
    expect(link!.pageUrl.startsWith(`https://learnursing.app${UNSUBSCRIBE_PATH}?t=v1.`)).toBe(true);
    expect(
      link!.oneClickUrl.startsWith(`https://learnursing.app${ONE_CLICK_UNSUBSCRIBE_PATH}?t=v1.`),
    ).toBe(true);
    expect(new URL(link!.pageUrl).searchParams.get("t")).toBe(
      new URL(link!.oneClickUrl).searchParams.get("t"),
    );
    expect(unsubscribeHeaders(link!)).toEqual({
      "List-Unsubscribe": `<${link!.oneClickUrl}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    });
  });

  it("gives no link without a secret, and warns once without naming anyone", async () => {
    vi.resetModules();
    const fresh = await import("./unsubscribe");
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    const linker = fresh.createUnsubscribeLinker({
      secret: null,
      origin: "https://learnursing.app",
    });
    expect(linker(USER, "assignment_reminders")).toBeNull();
    expect(linker(USER, "assignment_reminders")).toBeNull();
    expect(warned).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warned.mock.calls)).not.toContain(USER);
  });

  it("uses the clock when none is given", () => {
    const link = createUnsubscribeLinker({ secret: SECRET, origin: "https://learnursing.app" })(
      USER,
      "assignment_reminders",
    );
    const token = new URL(link!.pageUrl).searchParams.get("t");
    expect(verifyUnsubscribeToken(token, { secret: SECRET, now: new Date() }).ok).toBe(true);
  });
});
