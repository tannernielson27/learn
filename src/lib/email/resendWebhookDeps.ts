import { createEmailLogStore } from "@/lib/supabase/emailLog";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import type { ResendWebhookDeps, ResendWebhookLog, ResendWebhookStore } from "./resendWebhook";

const log: ResendWebhookLog = (level, message, details) => {
  const line = `[resend-webhook] ${message}`;
  if (level === "error") console.error(line, details);
  else if (level === "warn") console.warn(line, details);
  else console.info(line, details);
};

/**
 * The real dependencies of the Resend webhook route (#685). The service client is made only
 * when the handler asks for the store, which it does after the signature has been checked.
 */
export function resendWebhookDeps(): ResendWebhookDeps {
  let store: ResendWebhookStore | null = null;
  return {
    secret: process.env.RESEND_WEBHOOK_SECRET,
    store: () => (store ??= createEmailLogStore(createSupabaseServiceClient())),
    now: () => Date.now(),
    log,
  };
}
