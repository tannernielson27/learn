import { deletionMailDeps } from "@/lib/account/deletionMailDeps";
import { handleDeletionMail } from "@/lib/account/deletionMailRoute";

/** At most 50 sends; Vercel Hobby allows up to 60 seconds. */
export const maxDuration = 60;

/**
 * pg_cron's daily `learn-account-deletion` calls this after it has deleted the accounts past their
 * day (#708, docs/05 §7.8): it sends the queued 2-day reminders and "your account has been
 * deleted" notices. POST only, with `Authorization: Bearer <CRON_SECRET>`; any other method gets
 * Next's 405. See `handleDeletionMail`.
 */
export async function POST(request: Request): Promise<Response> {
  return handleDeletionMail(request, deletionMailDeps());
}
