"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import {
  endDevice,
  endOtherDevices,
  readCurrentSessionId,
  type DeviceActionState,
} from "@/lib/account/devices";
import { ACCOUNT_PATH } from "@/lib/auth/accountPaths";
import { readDemoAccount } from "@/lib/auth/demoAccount";
import { readViewer, type SignedInViewer } from "@/lib/classes/viewer";

async function signedInViewer(): Promise<SignedInViewer> {
  const viewer = await readViewer();
  if (viewer.status === "signed_out") {
    redirect(`/sign-in?next=${encodeURIComponent(ACCOUNT_PATH)}`);
  }
  return viewer;
}

// Everyone who taps "Use the demo account" shares it; one of them must not sign out the rest.
function isDemo(viewer: SignedInViewer): boolean {
  return readDemoAccount()?.email === viewer.email.toLowerCase();
}

/**
 * Signs out one of the signed-in person's other devices (#705). The form carries the device's
 * session id only; `end_my_session` answers for the caller's own sessions and refuses the one the
 * call is made with, so nothing here decides whose session it is.
 */
export async function signOutDevice(
  _previous: DeviceActionState,
  formData: FormData,
): Promise<DeviceActionState> {
  const viewer = await signedInViewer();
  const { supabase } = viewer;
  const result = await endDevice(formData.get("sessionId"), {
    isDemo: isDemo(viewer),
    currentSessionId: await readCurrentSessionId(() => supabase.auth.getClaims()),
    endSession: (id) => supabase.rpc("end_my_session", { p_session_id: id }),
  });
  if (result.status === "ended") refresh();
  return result;
}

/** Signs out every device but this one: Supabase Auth's logout with scope "others" (#705). */
export async function signOutOtherDevices(): Promise<DeviceActionState> {
  const viewer = await signedInViewer();
  const result = await endOtherDevices({
    isDemo: isDemo(viewer),
    signOutOthers: () => viewer.supabase.auth.signOut({ scope: "others" }),
  });
  if (result.status === "ended") refresh();
  return result;
}
