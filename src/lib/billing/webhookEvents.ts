/**
 * Exactly the events docs/05 §7.15 step 6 subscribes the endpoint to. Its own module, with no
 * imports, so `pnpm golive:check` (#669), which Node runs without a bundler, can read it too.
 */
export const HANDLED_EVENTS = [
  "checkout.session.completed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "customer.subscription.paused",
  "customer.subscription.resumed",
  "customer.subscription.trial_will_end",
  "invoice.paid",
  "invoice.payment_failed",
  "invoice.payment_action_required",
] as const;
