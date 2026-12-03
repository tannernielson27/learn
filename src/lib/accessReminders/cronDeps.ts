import { getMailer } from "@/lib/email";
import { canonicalSiteOrigin } from "@/lib/http/siteOrigin";
import { sharedRateLimitStore } from "@/lib/rateLimit/postgresStore";
import { createAccessReminderStore } from "@/lib/supabase/accessReminders";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import { createAccessReminderLimiter, type AccessReminderCronDeps } from "./cronRoute";

/**
 * The real dependencies of the access-reminder route (#665). The store and the mailer are made
 * only when a run asks for them, which is after the secret has been checked, so an unauthorised
 * request never builds a client that can read an address or send anything. The limiter is the
 * exception by design, as on the reminder route (#234).
 */
export function accessReminderCronDeps(): AccessReminderCronDeps {
  return {
    secret: process.env.CRON_SECRET,
    store: () => createAccessReminderStore(createSupabaseServiceClient()),
    mailer: getMailer,
    origin: (headers) => canonicalSiteOrigin(headers),
    limiter: createAccessReminderLimiter(sharedRateLimitStore()),
  };
}
