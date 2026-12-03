import type { Metadata } from "next";
import { AuthFrame } from "@/components/auth/AuthFrame";
import { UnsubscribeForm } from "@/components/emailPreferences/UnsubscribeForm";
import { UnusableLink } from "@/components/freeAccess/UnusableLink";
import { ALWAYS_SENT_LINE, EMAIL_CATEGORY_COPY } from "@/lib/email/kinds";
import { readUnsubscribeSecret, verifyUnsubscribeToken } from "@/lib/email/unsubscribe";
import { EMAIL_PREFERENCES_PATH, UNSUBSCRIBE_UNUSABLE } from "@/lib/emailPreferences/copy";
import { confirmUnsubscribe } from "./actions";

export const metadata: Metadata = {
  title: "Unsubscribe",
  // The token is the authority: no Referer carries it off the page, and nothing indexes it.
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

// Rendered for each request and never stored.
export const dynamic = "force-dynamic";

/**
 * The footer link of an optional email (#707): `/email/unsubscribe?t=<token>`. Opening it changes
 * nothing, so a link scanner switches nothing off; it checks the signature only to say which
 * emails the button turns off. The button posts through a Server Function. A mail client's own
 * Unsubscribe button posts to `./one-click` instead. No sign-in needed.
 */
export default async function UnsubscribePage({ searchParams }: PageProps<"/email/unsubscribe">) {
  const { t } = await searchParams;
  const token = typeof t === "string" ? t : null;
  const secret = readUnsubscribeSecret();
  const verified =
    token && secret ? verifyUnsubscribeToken(token, { secret, now: new Date() }) : null;

  if (!token || !verified?.ok) {
    return (
      <AuthFrame>
        <UnusableLink sentence={UNSUBSCRIBE_UNUSABLE} />
      </AuthFrame>
    );
  }

  const copy = EMAIL_CATEGORY_COPY[verified.category];
  return (
    <AuthFrame>
      <UnsubscribeForm
        action={confirmUnsubscribe.bind(null, token)}
        label={copy.label}
        description={copy.description}
        alwaysSent={ALWAYS_SENT_LINE}
        accountHref={EMAIL_PREFERENCES_PATH}
      />
    </AuthFrame>
  );
}
