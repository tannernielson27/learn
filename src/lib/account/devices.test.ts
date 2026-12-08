import { describe, expect, it, vi } from "vitest";
import {
  DEVICE_CURRENT,
  DEVICE_DEMO,
  DEVICE_FAILED,
  DEVICE_INVALID,
  OTHERS_DEMO,
  OTHERS_FAILED,
  endDevice,
  endOtherDevices,
  readCurrentSessionId,
  readSignedInDevices,
  type SessionRow,
} from "./devices";

const NOW = new Date("2026-12-03T18:00:00Z");
const CURRENT = "00000000-0000-4000-8000-0000000000a1";
const PHONE = "00000000-0000-4000-8000-0000000000a2";
const LAPTOP = "00000000-0000-4000-8000-0000000000a3";

const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const WINDOWS =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const MAC =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15";

const rows: SessionRow[] = [
  {
    id: LAPTOP,
    created_at: "2026-11-01T09:00:00Z",
    refreshed_at: "2026-12-03T17:30:00Z",
    user_agent: WINDOWS,
  },
  {
    id: PHONE,
    created_at: "2026-11-20T09:00:00Z",
    refreshed_at: "2026-11-28T12:00:00Z",
    user_agent: IPHONE,
  },
  {
    id: CURRENT,
    created_at: "2026-12-02T09:00:00Z",
    refreshed_at: "2026-12-03T17:59:00Z",
    user_agent: MAC,
  },
];

function lister(reply: { data: SessionRow[] | null; error: unknown }) {
  return vi.fn(async () => reply);
}

describe("readSignedInDevices", () => {
  it("lists every session with a friendly name and dates, this device first", async () => {
    const view = await readSignedInDevices({
      isDemo: false,
      currentSessionId: CURRENT,
      listSessions: lister({ data: rows, error: null }),
      now: NOW,
    });
    expect(view).toEqual({
      status: "listed",
      devices: [
        {
          id: CURRENT,
          label: "Safari on Mac",
          current: true,
          signedIn: "Signed in Dec 2, 2026",
          lastActive: "Active now",
        },
        {
          id: LAPTOP,
          label: "Chrome on Windows",
          current: false,
          signedIn: "Signed in Nov 1, 2026",
          lastActive: "Active in the last hour",
        },
        {
          id: PHONE,
          label: "Safari on iPhone",
          current: false,
          signedIn: "Signed in Nov 20, 2026",
          lastActive: "Last active Nov 28, 2026",
        },
      ],
    });
  });

  it("never carries the raw user agent, an address or a place to the page", async () => {
    const view = await readSignedInDevices({
      isDemo: false,
      currentSessionId: CURRENT,
      listSessions: lister({
        data: [{ ...rows[0], ip: "203.0.113.9" } as SessionRow],
        error: null,
      }),
      now: NOW,
    });
    const text = JSON.stringify(view);
    expect(text).not.toContain("203.0.113.9");
    expect(text).not.toContain("Mozilla");
  });

  it("shows the shared demo account no list at all, and reads nothing", async () => {
    const listSessions = lister({ data: rows, error: null });
    expect(
      await readSignedInDevices({
        isDemo: true,
        currentSessionId: CURRENT,
        listSessions,
        now: NOW,
      }),
    ).toEqual({ status: "shared" });
    expect(listSessions).not.toHaveBeenCalled();
  });

  it("reads as unavailable when the list cannot be read", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(
      await readSignedInDevices({
        isDemo: false,
        currentSessionId: CURRENT,
        listSessions: lister({ data: null, error: { code: "PGRST202", message: "secret" } }),
        now: NOW,
      }),
    ).toEqual({ status: "unavailable" });
    expect(JSON.stringify(logged.mock.calls)).not.toContain("secret");
    logged.mockRestore();
  });

  it("reads as unavailable when the call throws", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(
      await readSignedInDevices({
        isDemo: false,
        currentSessionId: CURRENT,
        listSessions: vi.fn(async () => {
          throw new Error("fetch failed");
        }),
        now: NOW,
      }),
    ).toEqual({ status: "unavailable" });
    logged.mockRestore();
  });

  it("marks no device as this one when the token carries no session, and keeps bad dates quiet", async () => {
    const view = await readSignedInDevices({
      isDemo: false,
      currentSessionId: null,
      listSessions: lister({
        data: [{ id: PHONE, created_at: "not a date", refreshed_at: null, user_agent: null }],
        error: null,
      }),
      now: NOW,
    });
    expect(view).toEqual({
      status: "listed",
      devices: [
        { id: PHONE, label: "Unknown device", current: false, signedIn: "", lastActive: "" },
      ],
    });
  });
});

describe("readCurrentSessionId", () => {
  it("reads the verified token's session_id claim", async () => {
    const getClaims = vi.fn(async () => ({ data: { claims: { session_id: CURRENT } } }));
    expect(await readCurrentSessionId(getClaims)).toBe(CURRENT);
  });

  it("is null for a missing or malformed claim, or a failing check", async () => {
    expect(await readCurrentSessionId(async () => ({ data: null }))).toBeNull();
    expect(
      await readCurrentSessionId(async () => ({ data: { claims: { session_id: "nope" } } })),
    ).toBeNull();
    expect(
      await readCurrentSessionId(async () => {
        throw new Error("down");
      }),
    ).toBeNull();
  });
});

describe("endDevice", () => {
  const ok = () => vi.fn(async () => ({ data: "ended" as string | null, error: null }));

  it("ends one of the caller's other devices by its id", async () => {
    const endSession = ok();
    expect(
      await endDevice(PHONE, { isDemo: false, currentSessionId: CURRENT, endSession }),
    ).toEqual({ status: "ended" });
    expect(endSession).toHaveBeenCalledWith(PHONE);
  });

  it("treats a device already gone, or not the caller's, as signed out without saying which", async () => {
    const endSession = vi.fn(async () => ({ data: "not_found", error: null }));
    expect(
      await endDevice(LAPTOP, { isDemo: false, currentSessionId: CURRENT, endSession }),
    ).toEqual({ status: "ended" });
  });

  it.each([[null], [""], ["not-a-uuid"], [`${PHONE}x`], [new File([], "x")]])(
    "refuses an id that is not a uuid (%s) before calling anything",
    async (raw) => {
      const endSession = ok();
      expect(
        await endDevice(raw as FormDataEntryValue | null, {
          isDemo: false,
          currentSessionId: CURRENT,
          endSession,
        }),
      ).toEqual({ status: "error", error: DEVICE_INVALID });
      expect(endSession).not.toHaveBeenCalled();
    },
  );

  it("refuses the device the person is using, here and in the database", async () => {
    const endSession = ok();
    expect(
      await endDevice(CURRENT, { isDemo: false, currentSessionId: CURRENT, endSession }),
    ).toEqual({ status: "error", error: DEVICE_CURRENT });
    expect(endSession).not.toHaveBeenCalled();

    const refused = vi.fn(async () => ({ data: "current", error: null }));
    expect(
      await endDevice(PHONE, { isDemo: false, currentSessionId: null, endSession: refused }),
    ).toEqual({ status: "error", error: DEVICE_CURRENT });
  });

  it("refuses the shared demo account", async () => {
    const endSession = ok();
    expect(await endDevice(PHONE, { isDemo: true, currentSessionId: CURRENT, endSession })).toEqual(
      { status: "error", error: DEVICE_DEMO },
    );
    expect(endSession).not.toHaveBeenCalled();
  });

  it("gives a plain reason when the call fails or throws", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const failing = vi.fn(async () => ({ data: null, error: { code: "42501" } }));
    expect(
      await endDevice(PHONE, { isDemo: false, currentSessionId: CURRENT, endSession: failing }),
    ).toEqual({ status: "error", error: DEVICE_FAILED });
    const throwing = vi.fn(async () => {
      throw new Error("fetch failed");
    });
    expect(
      await endDevice(PHONE, { isDemo: false, currentSessionId: CURRENT, endSession: throwing }),
    ).toEqual({ status: "error", error: DEVICE_FAILED });
    logged.mockRestore();
  });
});

describe("endOtherDevices", () => {
  it("signs out every other device", async () => {
    const signOutOthers = vi.fn(async () => ({ error: null }));
    expect(await endOtherDevices({ isDemo: false, signOutOthers })).toEqual({ status: "ended" });
    expect(signOutOthers).toHaveBeenCalledTimes(1);
  });

  it("refuses the shared demo account", async () => {
    const signOutOthers = vi.fn(async () => ({ error: null }));
    expect(await endOtherDevices({ isDemo: true, signOutOthers })).toEqual({
      status: "error",
      error: OTHERS_DEMO,
    });
    expect(signOutOthers).not.toHaveBeenCalled();
  });

  it("gives a plain reason when the sign-out fails or throws", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(
      await endOtherDevices({
        isDemo: false,
        signOutOthers: async () => ({ error: { status: 500 } }),
      }),
    ).toEqual({ status: "error", error: OTHERS_FAILED });
    expect(
      await endOtherDevices({
        isDemo: false,
        signOutOthers: async () => {
          throw new Error("down");
        },
      }),
    ).toEqual({ status: "error", error: OTHERS_FAILED });
    logged.mockRestore();
  });
});
