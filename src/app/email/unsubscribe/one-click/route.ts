import { NextResponse, type NextRequest } from "next/server";
import { UNSUBSCRIBE_PATH } from "@/lib/email/unsubscribe";
import { unsubscribeWithToken, type UnsubscribeOutcome } from "@/lib/emailPreferences/unsubscribe";
import { unsubscribeDeps } from "@/lib/emailPreferences/unsubscribeDeps";

/**
 * RFC 8058 one-click unsubscribe (#707): the address in an optional email's `List-Unsubscribe`
 * header. A mail client's own Unsubscribe button posts `List-Unsubscribe=One-Click` here, with no
 * session and no cookies; the signed token in `?t=` is the whole authority, and it can only switch
 * its one category off for its one account.
 *
 * A GET changes nothing: it is sent on to the page that asks first, because link scanners and
 * prefetchers follow every address in an email.
 *
 * The answer is plain text, never cached, and the same `done` whether or not the account exists.
 */

const HEADERS = {
  "content-type": "text/plain; charset=utf-8",
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
  "x-robots-tag": "noindex, nofollow",
} as const;

const ANSWERS: Record<UnsubscribeOutcome["status"], { body: string; status: number }> = {
  done: { body: "Unsubscribed.", status: 200 },
  invalid: { body: "This unsubscribe link does not work.", status: 400 },
  rate_limited: { body: "Too many tries. Try again in a few minutes.", status: 429 },
  unavailable: { body: "Unsubscribing is not working just now. Try again later.", status: 503 },
};

export async function POST(request: NextRequest): Promise<NextResponse> {
  const token = request.nextUrl.searchParams.get("t");
  const outcome = await unsubscribeWithToken(token, unsubscribeDeps(request.headers));
  const answer = ANSWERS[outcome.status];
  return new NextResponse(answer.body, { status: answer.status, headers: HEADERS });
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const target = new URL(UNSUBSCRIBE_PATH, request.nextUrl.origin);
  const token = request.nextUrl.searchParams.get("t");
  if (token) target.searchParams.set("t", token);
  const redirect = NextResponse.redirect(target, 303);
  redirect.headers.set("cache-control", "no-store");
  redirect.headers.set("referrer-policy", "no-referrer");
  return redirect;
}
