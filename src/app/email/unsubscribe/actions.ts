"use server";

import { headers } from "next/headers";
import type { UnsubscribeFormState } from "@/components/emailPreferences/UnsubscribeForm";
import { unsubscribeWithToken } from "@/lib/emailPreferences/unsubscribe";
import { unsubscribeDeps } from "@/lib/emailPreferences/unsubscribeDeps";

/**
 * "Turn off" on `/email/unsubscribe` (#707). Bound to the link's token by the page; the form data
 * is not read. A Server Function, so opening the link switches nothing off, and Next refuses a
 * post whose Origin is not this site. No session is needed: the signed token is the authority.
 */
export async function confirmUnsubscribe(token: string): Promise<UnsubscribeFormState> {
  const outcome = await unsubscribeWithToken(token, unsubscribeDeps(await headers()));
  return outcome.status === "done" ? { status: "done" } : { status: outcome.status };
}
