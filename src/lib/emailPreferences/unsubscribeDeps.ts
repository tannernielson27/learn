import { readUnsubscribeSecret } from "@/lib/email/unsubscribe";
import { setEmailPreferenceAsService } from "@/lib/supabase/emailPreferences";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import type { RequestHeaders } from "@/lib/auth/signInRateLimit";
import type { UnsubscribeDeps } from "./unsubscribe";
import { takeUnsubscribeAttempt } from "./unsubscribeLimit";

/**
 * The real dependencies of an unsubscribe (#707). The service client is made only once the token
 * has been checked (`switchOff` runs last), and does one thing: `set_email_preference`.
 */
export function unsubscribeDeps(requestHeaders: RequestHeaders): UnsubscribeDeps {
  return {
    secret: readUnsubscribeSecret(),
    now: new Date(),
    allow: () => takeUnsubscribeAttempt(requestHeaders),
    switchOff: (userId, category) =>
      setEmailPreferenceAsService(createSupabaseServiceClient(), userId, category, false),
  };
}
