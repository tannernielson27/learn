// Program trials and contracts, for the owner (#664, ADR 0020): Program is sold to nursing
// schools by the owner and never priced in the app. A school is named by the address of the
// teacher who started its workspace.
//
// THE FALLBACK. The owner's People page (/owner/people, #689, ADR 0021 §7) is the primary path:
// Give a Program, Extend and Revoke there call the same database functions, email the founder and
// are audited. This script stays for when the page is not available, and for
// `contract --replace-subscription`, which the page does not do.
//
//   node --env-file=.env.local scripts/program.mjs trial <founder-email> --band S|M|L|XL [--cap N] [--note "..."]
//   node --env-file=.env.local scripts/program.mjs contract <founder-email> --band ... --starts YYYY-MM-DD
//       --ends YYYY-MM-DD --ref "<contract ref>" [--note "..."] [--replace-subscription]
//   node --env-file=.env.local scripts/program.mjs extend <founder-email> --ends YYYY-MM-DD
//   node --env-file=.env.local scripts/program.mjs list
//   node --env-file=.env.local scripts/program.mjs revoke <founder-email>
//   node --env-file=.env.local scripts/program.mjs invoice <founder-email> --band S|M|L|XL
//       [--amount <cents>, XL only] [--discount founding,multi_year_2,...] [--po PO-123]
//       [--term-start YYYY-MM-DD] [--send]
//
// or the same through `pnpm program ...`.
//
// Reads NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY, as the app's server does, and talks to
// whichever project they name: it prints that project first. Only `contract
// --replace-subscription` reads STRIPE_SECRET_KEY, and only when the workspace has a live
// subscription; its mode must match the subscription's. `invoice` (#666) always reads it: it drafts
// a Program invoice in that Stripe account, and finalizes and sends it only with --send. docs/05
// §7.15 and "Selling a Program" have the steps.
import { createClient } from "@supabase/supabase-js";
import Stripe from "stripe";
import { parseArgs, USAGE } from "./program/args.mjs";
import {
  extendContract,
  formatGrants,
  grantContract,
  grantTrial,
  listGrants,
  revokeProgram,
  stripeKeyMode,
} from "./program/commands.mjs";
import { createProgramInvoice, formatCents } from "./program/invoice.mjs";

// The same version as src/lib/billing/stripe.ts.
const STRIPE_API_VERSION = "2026-09-30.endive";

function fail(message) {
  console.error(message);
  process.exit(1);
}

/** The last day a grant counts, in Mountain time, from the instant it expires. */
function lastDay(iso) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Denver" }).format(
    new Date(new Date(iso).getTime() - 1),
  );
}

const REFUSALS = {
  unknown_founder:
    "No workspace was found for that address: it must be the address of the teacher who started the workspace and still teaches in it.",
  bad_band: "The band was refused: S, M or L, or XL with --cap 1 to 500.",
  bad_dates: "The dates were refused: the end must be after the start, and not already past.",
  has_program: "That workspace already has an open contract. Extend it, or revoke it first.",
  trial_used: "That workspace has had its Program trial. One trial per workspace.",
  no_program: "That workspace has no contract to extend.",
};

const args = parseArgs(process.argv.slice(2));
if (args.error) fail(`${args.error}\n\n${USAGE}`);

const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
const secret = process.env.SUPABASE_SECRET_KEY?.trim();
if (!url || !secret) fail("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY must be set.");
if (secret.startsWith("sb_publishable_")) fail("SUPABASE_SECRET_KEY holds a publishable key.");

const client = createClient(url, secret, {
  auth: { persistSession: false, autoRefreshToken: false },
});
console.log(`Project: ${new URL(url).host}`);

if (args.command === "trial") {
  const trial = await grantTrial(client, args);
  if (trial.status !== "granted") fail(`Not granted: ${REFUSALS[trial.status] ?? trial.status}`);
  console.log(
    `Granted a Program trial (band ${args.band}) to ${args.email}'s workspace. It ends ${lastDay(trial.expiresAt)}.`,
  );
} else if (args.command === "contract") {
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  const stripeMode = stripeKeyMode(key);
  if (key && !stripeMode) fail("STRIPE_SECRET_KEY is not a secret or restricted key.");
  const stripe =
    stripeMode && args.replaceSubscription
      ? new Stripe(key, { apiVersion: STRIPE_API_VERSION, maxNetworkRetries: 2 })
      : null;
  const result = await grantContract(client, { stripe, stripeMode }, args);
  if (result.status === "has_subscription") {
    fail(
      [
        `"${result.workspace}" has a Stripe subscription (${result.subscriptionStatus}). Nothing was granted.`,
        "To replace it with this contract, run the same command with --replace-subscription: the",
        "contract is granted and the subscription is set to cancel at the end of its period.",
      ].join("\n"),
    );
  }
  if (result.status === "no_stripe_key") {
    fail("Replacing a subscription needs STRIPE_SECRET_KEY. Nothing was granted.");
  }
  if (result.status === "stripe_mode_mismatch") {
    fail(
      "STRIPE_SECRET_KEY is for the other Stripe mode than this workspace's subscription. Nothing was granted.",
    );
  }
  if (result.status !== "granted") fail(`Not granted: ${REFUSALS[result.status] ?? result.status}`);
  console.log(
    `Granted a Program contract (band ${args.band}, ref ${args.ref}) to "${result.workspace}". It ends ${lastDay(result.expiresAt)}.`,
  );
  if (result.subscription === "cancelling") {
    console.log("Its Stripe subscription is set to cancel at the end of the current period.");
  } else if (result.subscription === "already_cancelling") {
    console.log("Its Stripe subscription was already set to cancel at the end of its period.");
  } else if (result.subscription === "cancel_failed") {
    fail(
      `The contract stands, but Stripe refused to cancel the subscription: ${result.subscriptionError}\n` +
        "Cancel it at the period's end in the Stripe dashboard.",
    );
  }
} else if (args.command === "extend") {
  const extended = await extendContract(client, args);
  if (extended.status !== "extended") {
    fail(`Not extended: ${REFUSALS[extended.status] ?? extended.status}`);
  }
  console.log(`Extended ${args.email}'s contract. It now ends ${lastDay(extended.expiresAt)}.`);
} else if (args.command === "invoice") {
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  const stripeMode = stripeKeyMode(key);
  if (!key) fail("An invoice needs STRIPE_SECRET_KEY. Nothing was made.");
  if (!stripeMode) fail("STRIPE_SECRET_KEY is not a secret or restricted key. Nothing was made.");
  console.log(`Stripe: ${stripeMode} mode`);
  const stripe = new Stripe(key, { apiVersion: STRIPE_API_VERSION, maxNetworkRetries: 2 });
  const result = await createProgramInvoice(client, { stripe, stripeMode }, args);
  if (result.status === "refused") fail(`Not invoiced: ${result.error}`);
  if (result.status === "stripe_mode_mismatch") {
    fail(
      `"${result.workspace}" has a Stripe customer in the other mode than STRIPE_SECRET_KEY. Nothing was made.`,
    );
  }
  if (result.status === "customer_deleted") {
    fail(
      `"${result.workspace}"'s Stripe customer was deleted. Settle it in the dashboard first. Nothing was made.`,
    );
  }
  if (result.status === "no_price") {
    fail(
      `No active ${result.lookupKey} at the list price: run pnpm stripe:catalog first. Nothing was made.`,
    );
  }
  if (result.status !== "drafted" && result.status !== "sent") {
    fail(`Not invoiced: ${REFUSALS[result.status] ?? result.status}`);
  }
  console.log(
    `${result.customer === "created" ? "Created" : "Reused"} Stripe customer ${result.customerId} for "${result.workspace}".`,
  );
  console.log(
    `Invoice ${result.invoiceId}: list ${formatCents(result.list)}, net ${formatCents(result.net)}.`,
  );
  if (result.status === "sent") {
    console.log(`Finalized and sent to the school. Hosted page: ${result.hostedUrl ?? "(none)"}`);
  } else {
    console.log("A draft: nothing was sent. Review it in the dashboard, then finalize and send it");
    console.log("there, or delete it and run the same command with --send (a second run makes a");
    console.log("second invoice). The hosted page exists once it is sent.");
  }
  console.log(`Dashboard: ${result.dashboardUrl}`);
  console.log("Access is not granted: run `program contract` when the school signs.");
} else if (args.command === "list") {
  console.log(formatGrants(await listGrants(client)));
} else {
  const revoked = await revokeProgram(client, args.email);
  if (revoked.status !== "revoked")
    fail(`Not revoked: ${REFUSALS[revoked.status] ?? revoked.status}`);
  console.log(`Revoked ${revoked.grants} Program trial or contract grant(s) for ${args.email}.`);
}
