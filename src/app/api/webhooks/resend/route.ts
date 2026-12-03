import { handleResendWebhook } from "@/lib/email/resendWebhook";
import { resendWebhookDeps } from "@/lib/email/resendWebhookDeps";

/**
 * Resend's webhook (#685, ADR 0021 §3): delivery, bounces and complaints for the email log. POST
 * only; any other method gets Next's 405. Outside `src/proxy.ts`'s production matcher, like the
 * Stripe webhook: Resend has no session, and the proxy must never redirect it. See
 * `handleResendWebhook`.
 */
export async function POST(request: Request): Promise<Response> {
  return handleResendWebhook(request, resendWebhookDeps());
}
