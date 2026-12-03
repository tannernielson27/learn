import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ContinueButton } from "@/components/auth/ContinueButton";
import { readConfirmLink } from "@/lib/auth/confirm";
import { confirmSignIn } from "./actions";
import { AuthFrame, AUTH_HEADING, AUTH_SUBLINE } from "@/components/auth/AuthFrame";

// The page holds a live, unspent token until the button is pressed: render it per request, never
// from a cache, so Next answers it with `Cache-Control: no-store` (checked on the response in
// e2e/auth.spec.ts).
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Finish signing in",
  // The address carries the link's token hash: never send it on as a Referer, never index it.
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

/**
 * Where the sign-in email's link lands (#305). Loading it uses nothing: mail scanners open links
 * to inspect them, and a link that signed in on that visit would be spent before the person got
 * to it. The button posts the link to `confirmSignIn`, which is the only thing that uses it. A
 * link that cannot be read goes straight back to sign-in, the same as a spent one.
 */
export default async function ConfirmPage({ searchParams }: PageProps<"/auth/confirm">) {
  const link = readConfirmLink(await searchParams);
  if (!link.ok) redirect(link.failed);

  // #704: one of the two links of a sign-in email change. The button still spends it.
  const change = link.type === "email_change";
  return (
    <AuthFrame>
      <h1 className={AUTH_HEADING}>
        {change ? "Confirm your new sign-in email" : "Finish signing in"}
      </h1>
      <p className={AUTH_SUBLINE}>
        {change
          ? "Continue to confirm the change to your sign-in email."
          : "Continue to sign in on this device."}
      </p>
      <form action={confirmSignIn}>
        <input type="hidden" name="token_hash" value={link.tokenHash} />
        <input type="hidden" name="type" value={link.type} />
        <input type="hidden" name="next" value={link.next} />
        <ContinueButton />
      </form>
    </AuthFrame>
  );
}
