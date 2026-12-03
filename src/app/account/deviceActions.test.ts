import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEVICE_CURRENT, DEVICE_DEMO, DEVICE_INVALID, OTHERS_DEMO } from "@/lib/account/devices";

const redirect = vi.hoisted(() =>
  vi.fn((path: string): never => {
    throw new Error(`redirect:${path}`);
  }),
);
vi.mock("next/navigation", () => ({ redirect }));

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/cache", () => ({ refresh }));

const ME = "00000000-0000-4000-8000-0000000000a1";
const CURRENT = "00000000-0000-4000-8000-0000000000c1";
const OTHER = "00000000-0000-4000-8000-0000000000c2";

// The signed-in person's own cookie client. end_my_session answers for auth.uid() alone, so
// nothing the form carries can choose whose session it is.
const rpc = vi.fn<
  (name: string, args?: Record<string, unknown>) => Promise<{ data: string | null; error: unknown }>
>(async () => ({
  data: "ended",
  error: null,
}));
const signOut = vi.fn<(options?: { scope?: string }) => Promise<{ error: unknown }>>(async () => ({
  error: null,
}));
const getClaims = vi.fn(async () => ({ data: { claims: { sub: ME, session_id: CURRENT } } }));

const viewer = vi.hoisted(() => ({ current: { status: "signed_out" } as Record<string, unknown> }));
vi.mock("@/lib/classes/viewer", () => ({ readViewer: async () => viewer.current }));

const demo = vi.hoisted(() => ({ current: null as { email: string; password: string } | null }));
vi.mock("@/lib/auth/demoAccount", () => ({ readDemoAccount: () => demo.current }));

import { signOutDevice, signOutOtherDevices } from "./deviceActions";

const idle = { status: "idle" } as const;

function form(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

function signedIn(email = "nurse@school.edu") {
  viewer.current = {
    status: "signed_in",
    userId: ME,
    email,
    role: "student",
    displayName: null,
    supabase: { rpc, auth: { signOut, getClaims } },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  viewer.current = { status: "signed_out" };
  demo.current = null;
});

describe("signOutDevice", () => {
  it("ends the named device through the caller's own client, and refreshes the page", async () => {
    signedIn();
    expect(await signOutDevice(idle, form({ sessionId: OTHER }))).toEqual({ status: "ended" });
    expect(rpc).toHaveBeenCalledWith("end_my_session", { p_session_id: OTHER });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("never sends a user id, whatever the form carries", async () => {
    signedIn();
    await signOutDevice(idle, form({ sessionId: OTHER, userId: "someone-else", sub: "x" }));
    expect(rpc.mock.calls[0][1]).toEqual({ p_session_id: OTHER });
  });

  it("refuses an id that is not a uuid", async () => {
    signedIn();
    expect(await signOutDevice(idle, form({ sessionId: "1; drop table" }))).toEqual({
      status: "error",
      error: DEVICE_INVALID,
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("refuses the device the person is using", async () => {
    signedIn();
    expect(await signOutDevice(idle, form({ sessionId: CURRENT }))).toEqual({
      status: "error",
      error: DEVICE_CURRENT,
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("refuses the shared demo account", async () => {
    signedIn("demo@learnursing.app");
    demo.current = { email: "demo@learnursing.app", password: "password1" };
    expect(await signOutDevice(idle, form({ sessionId: OTHER }))).toEqual({
      status: "error",
      error: DEVICE_DEMO,
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("sends a signed-out visitor to sign in", async () => {
    await expect(signOutDevice(idle, form({ sessionId: OTHER }))).rejects.toThrow(
      "redirect:/sign-in?next=%2Faccount",
    );
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("signOutOtherDevices", () => {
  it("signs out every other device with Supabase's own scope, and refreshes the page", async () => {
    signedIn();
    expect(await signOutOtherDevices()).toEqual({ status: "ended" });
    expect(signOut).toHaveBeenCalledWith({ scope: "others" });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("refuses the shared demo account", async () => {
    signedIn("demo@learnursing.app");
    demo.current = { email: "demo@learnursing.app", password: "password1" };
    expect(await signOutOtherDevices()).toEqual({
      status: "error",
      error: OTHERS_DEMO,
    });
    expect(signOut).not.toHaveBeenCalled();
  });

  it("sends a signed-out visitor to sign in", async () => {
    await expect(signOutOtherDevices()).rejects.toThrow("redirect:");
    expect(signOut).not.toHaveBeenCalled();
  });
});
