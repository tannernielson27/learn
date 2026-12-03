import { getMailer } from "@/lib/email";
import { createLoggedEmailSender } from "@/lib/email/send";
import { canonicalSiteOrigin } from "@/lib/http/siteOrigin";
import { sharedRateLimitStore } from "@/lib/rateLimit/postgresStore";
import { createEmailLogStore } from "@/lib/supabase/emailLog";
import { createOwnerDigestStore } from "@/lib/supabase/ownerDigest";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import { createDigestLimiter, type OwnerDigestDeps } from "./digestRoute";

/**
 * The real dependencies of the owner digest route. The service client is made only when a run
 * asks for it, which is after the secret has been checked, so an unauthorised request never
 * builds a client that can read or send anything.
 */
export function ownerDigestDeps(): OwnerDigestDeps {
  let service: ReturnType<typeof createSupabaseServiceClient> | undefined;
  const serviceClient = () => (service ??= createSupabaseServiceClient());
  return {
    secret: process.env.CRON_SECRET,
    rows: (since) => createOwnerDigestStore(serviceClient()).rows(since),
    recipients: () => createOwnerDigestStore(serviceClient()).recipients(),
    send: () =>
      createLoggedEmailSender({ mailer: getMailer(), log: createEmailLogStore(serviceClient()) }),
    origin: (headers) => canonicalSiteOrigin(headers),
    limiter: createDigestLimiter(sharedRateLimitStore()),
  };
}
