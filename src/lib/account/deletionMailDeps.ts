import { getMailer } from "@/lib/email";
import { createLoggedEmailSender } from "@/lib/email/send";
import { canonicalSiteOrigin } from "@/lib/http/siteOrigin";
import { sharedRateLimitStore } from "@/lib/rateLimit/postgresStore";
import { createAccountDeletionMailStore } from "@/lib/supabase/accountDeletion";
import { createEmailLogStore } from "@/lib/supabase/emailLog";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import { createDeletionMailLimiter, type DeletionMailDeps } from "./deletionMailRoute";

/**
 * The real dependencies of the account deletion mail route (#708). The service client is made
 * only when a run asks for it, after the secret has been checked, so an unauthorised request never
 * builds a client that can read an address or send anything.
 */
export function deletionMailDeps(): DeletionMailDeps {
  let service: ReturnType<typeof createSupabaseServiceClient> | undefined;
  const serviceClient = () => (service ??= createSupabaseServiceClient());
  return {
    secret: process.env.CRON_SECRET,
    store: () => createAccountDeletionMailStore(serviceClient()),
    send: () =>
      createLoggedEmailSender({ mailer: getMailer(), log: createEmailLogStore(serviceClient()) }),
    origin: (headers) => canonicalSiteOrigin(headers),
    limiter: createDeletionMailLimiter(sharedRateLimitStore()),
  };
}
