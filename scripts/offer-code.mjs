// Semester codes, for the owner (#663, ADR 0020): issue a single-use code for a semester pass,
// list them, revoke one.
//
//   node --env-file=.env.local scripts/offer-code.mjs issue --offer individual_semester|team_semester [--email <address>] [--note "<note>"]
//   node --env-file=.env.local scripts/offer-code.mjs list
//   node --env-file=.env.local scripts/offer-code.mjs revoke <id|code>
//
// or the same through `pnpm offer-code issue|list|revoke ...`.
//
// Reads NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY, as the app's server does, and talks to
// whichever project they name: it prints that project first, as scripts/beta-pass.mjs does. The
// code is printed once and goes nowhere else; the database keeps only its digest. Give it to the
// prospect yourself. The founder types it under "Have a code?" in Billing and pays once through
// Checkout. docs/05 §7.15 has the steps.
import { createClient } from "@supabase/supabase-js";
import { parseArgs, USAGE } from "./offer-code/args.mjs";
import { formatCodes, issueCode, listCodes, revokeCode } from "./offer-code/commands.mjs";

function fail(message) {
  console.error(message);
  process.exit(1);
}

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

if (args.command === "issue") {
  const issued = await issueCode(client, { offer: args.offer, email: args.email, note: args.note });
  if (issued.status === "invalid_email") fail(`"${args.email}" is not an email address.`);
  if (issued.status !== "issued") fail(`Not issued: ${issued.status}. Run it again.`);
  const bound = args.email ? `for ${args.email} only` : "for any address";
  console.log(
    `Issued a ${args.offer} code ${bound}. It works once, until ${issued.expiresAt.slice(0, 10)}.`,
  );
  console.log("");
  console.log(`  ${issued.code}`);
  console.log("");
  console.log("Give it to the prospect yourself. It is shown this once and stored nowhere; if it");
  console.log(`is lost, revoke it (pnpm offer-code revoke ${issued.codeId}) and issue another.`);
} else if (args.command === "list") {
  console.log(formatCodes(await listCodes(client)));
} else {
  const revoked = await revokeCode(client, { id: args.id, code: args.code });
  console.log(
    revoked === 1
      ? "Revoked the code."
      : "Nothing revoked: no unused, unrevoked code matches. A used code is left as it is.",
  );
}
