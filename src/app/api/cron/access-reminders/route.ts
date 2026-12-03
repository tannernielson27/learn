import { handleAccessReminderCron } from "@/lib/accessReminders/cronRoute";
import { accessReminderCronDeps } from "@/lib/accessReminders/cronDeps";

/** At most 50 sends; Vercel Hobby allows up to 60 seconds. */
export const maxDuration = 60;

/**
 * pg_cron calls this once a day (#665, ADR 0020): the emails before a semester pass, a Program
 * trial or a Program contract ends. POST only, with `Authorization: Bearer <CRON_SECRET>`; any
 * other method gets Next's 405. See `handleAccessReminderCron`.
 */
export async function POST(request: Request): Promise<Response> {
  return handleAccessReminderCron(request, accessReminderCronDeps());
}
