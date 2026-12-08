import { z } from "zod";
import { deviceLabel } from "./deviceLabel";

/**
 * Signed-in devices (#705): the account page's list of the person's own sessions, and signing
 * one or all of the others out. Everything here takes its reads and writes as arguments, so the
 * rules are tested without Supabase; the Server Functions pass the signed-in person's own client.
 *
 * Whose sessions they are is never the caller's to say: `list_my_sessions` and `end_my_session`
 * (20261208000200_account_devices.sql) answer for `auth.uid()` alone. The form carries only the
 * id of the device to sign out, which is checked to be a uuid and not this device's.
 */

/** A row of `public.list_my_sessions()`. */
export interface SessionRow {
  id: string;
  created_at: string;
  refreshed_at: string | null;
  user_agent: string | null;
}

/** What the page shows for one device. No user agent string, no address, no place. */
export interface SignedInDevice {
  id: string;
  label: string;
  current: boolean;
  signedIn: string;
  lastActive: string;
}

export type DevicesView =
  | { status: "listed"; devices: SignedInDevice[] }
  /** The shared demo account: a line that it is shared, and no list or buttons. */
  | { status: "shared" }
  | { status: "unavailable" };

export type DeviceActionState =
  { status: "idle" } | { status: "ended" } | { status: "error"; error: string };

export const DEVICE_INVALID = "That device could not be found. Reload the page and try again.";
export const DEVICE_CURRENT =
  "That is the device you are using now. To leave it, sign out from the menu.";
export const DEVICE_DEMO = "The demo account is shared, so its devices cannot be signed out.";
export const DEVICE_FAILED = "That device could not be signed out just now. Try again.";
export const OTHERS_DEMO = DEVICE_DEMO;
export const OTHERS_FAILED = "Your other devices could not be signed out just now. Try again.";

const HOUR_MS = 60 * 60 * 1000;

// Pinned to UTC so a date renders the same on the server and in any browser.
const DATE = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });

const sessionId = z.uuid();

function parseDate(iso: string | null): Date | null {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}

function toDevice(row: SessionRow, currentSessionId: string | null, now: Date): SignedInDevice {
  const current = currentSessionId !== null && row.id === currentSessionId;
  const signedIn = parseDate(row.created_at);
  const active = parseDate(row.refreshed_at);
  let lastActive = "";
  if (current) lastActive = "Active now";
  else if (active && now.getTime() - active.getTime() < HOUR_MS) {
    lastActive = "Active in the last hour";
  } else if (active) lastActive = `Last active ${DATE.format(active)}`;
  return {
    id: row.id,
    label: deviceLabel(row.user_agent),
    current,
    signedIn: signedIn ? `Signed in ${DATE.format(signedIn)}` : "",
    lastActive,
  };
}

function activeTime(row: SessionRow): number {
  return parseDate(row.refreshed_at)?.getTime() ?? 0;
}

export interface ReadDevicesDeps {
  isDemo: boolean;
  currentSessionId: string | null;
  listSessions: () => PromiseLike<{ data: SessionRow[] | null; error: unknown }>;
  now?: Date;
}

/** The person's own devices, this one first and then the most recently active. */
export async function readSignedInDevices(deps: ReadDevicesDeps): Promise<DevicesView> {
  if (deps.isDemo) return { status: "shared" };
  try {
    const { data, error } = await deps.listSessions();
    if (error || !data) {
      const { code, status } = (error ?? {}) as { code?: string; status?: number };
      console.error("[account] signed-in devices could not be read", { code, status });
      return { status: "unavailable" };
    }
    const now = deps.now ?? new Date();
    const sorted = [...data].sort((a, b) => {
      const aCurrent = a.id === deps.currentSessionId ? 1 : 0;
      const bCurrent = b.id === deps.currentSessionId ? 1 : 0;
      return bCurrent - aCurrent || activeTime(b) - activeTime(a);
    });
    return {
      status: "listed",
      devices: sorted.map((row) => toDevice(row, deps.currentSessionId, now)),
    };
  } catch {
    console.error("[account] signed-in devices could not be read", { code: "threw" });
    return { status: "unavailable" };
  }
}

/** The verified token's `session_id` claim, or null when it has none that is a uuid. */
export async function readCurrentSessionId(
  getClaims: () => PromiseLike<{ data: { claims?: Record<string, unknown> } | null }>,
): Promise<string | null> {
  try {
    const { data } = await getClaims();
    const parsed = sessionId.safeParse(data?.claims?.session_id);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export interface EndDeviceDeps {
  isDemo: boolean;
  currentSessionId: string | null;
  endSession: (id: string) => PromiseLike<{ data: string | null; error: unknown }>;
}

/**
 * Signs out one of the person's other devices. A device that is already gone, or that is not
 * theirs, reads the same as one just signed out: the list is reloaded either way, and the answer
 * says nothing about anyone else's sessions.
 */
export async function endDevice(
  raw: FormDataEntryValue | null,
  deps: EndDeviceDeps,
): Promise<DeviceActionState> {
  if (deps.isDemo) return { status: "error", error: DEVICE_DEMO };
  const parsed = sessionId.safeParse(typeof raw === "string" ? raw.trim() : raw);
  if (!parsed.success) return { status: "error", error: DEVICE_INVALID };
  const id = parsed.data.toLowerCase();
  if (deps.currentSessionId !== null && id === deps.currentSessionId.toLowerCase()) {
    return { status: "error", error: DEVICE_CURRENT };
  }
  try {
    const { data, error } = await deps.endSession(id);
    if (!error && (data === "ended" || data === "not_found")) return { status: "ended" };
    if (!error && data === "current") return { status: "error", error: DEVICE_CURRENT };
    const { code, status } = (error ?? {}) as { code?: string; status?: number };
    console.error("[account] a device was not signed out", { code, status, answer: data });
  } catch {
    console.error("[account] a device was not signed out", { code: "threw" });
  }
  return { status: "error", error: DEVICE_FAILED };
}

export interface EndOthersDeps {
  isDemo: boolean;
  signOutOthers: () => PromiseLike<{ error: unknown }>;
}

/** Signs out every device but this one: Supabase Auth's own logout with scope "others". */
export async function endOtherDevices(deps: EndOthersDeps): Promise<DeviceActionState> {
  if (deps.isDemo) return { status: "error", error: OTHERS_DEMO };
  try {
    const { error } = await deps.signOutOthers();
    if (!error) return { status: "ended" };
    const { code, status } = error as { code?: string; status?: number };
    console.error("[account] other devices were not signed out", { code, status });
  } catch {
    console.error("[account] other devices were not signed out", { code: "threw" });
  }
  return { status: "error", error: OTHERS_FAILED };
}
