// What `scripts/program.mjs` does (#664, ADR 0020), each through service-role functions. The
// Supabase client and the Stripe client are handed in, so the tests use fakes and nothing here
// ever reaches Stripe on its own.

const CREATED_BY = "owner";

async function call(client, name, args) {
  const { data, error } = await client.rpc(name, args);
  if (error) throw new Error(`${name} failed (${error.code ?? "no code"}): ${error.message}`);
  return data;
}

/** "live" or "test" for a secret (sk_) or restricted (rk_) Stripe key, null for anything else. */
export function stripeKeyMode(key) {
  const match = /^(?:sk|rk)_(live|test)_/.exec((key ?? "").trim());
  return match ? match[1] : null;
}

/** A 30-day Program trial. `{ status, expiresAt }`; status 'granted' or the refusal. */
export async function grantTrial(client, { email, band, cap, note }) {
  const data = await call(client, "grant_program_trial", {
    p_founder_email: email,
    p_band: band,
    p_teacher_cap: cap,
    p_note: note,
    p_created_by: CREATED_BY,
  });
  const row = data?.[0];
  return { status: row?.status ?? "unknown", expiresAt: row?.expires_at ?? null };
}

/**
 * A signed contract. Reads the founder's workspace first: a live Stripe subscription (trialing,
 * active or past_due in this database's mode, not already set to cancel) stops it with
 * 'has_subscription', unless `replaceSubscription`, when the contract is granted and then the
 * subscription is set to cancel at the end of its period, so the school is not charged twice.
 *
 * `stripe` is a Stripe client (or null when no key is set) and `stripeMode` its key's mode.
 * Answers `{ status, workspace?, expiresAt?, subscription? }`:
 *   subscription 'none', 'already_cancelling', 'cancelling' or 'cancel_failed' (with
 *   subscriptionError: the grant stands; cancel it in the Stripe dashboard).
 */
export async function grantContract(client, { stripe, stripeMode }, contract) {
  const workspace = (
    await call(client, "program_workspace", { p_founder_email: contract.email })
  )?.[0];
  if (!workspace) return { status: "unknown_founder" };
  const name = workspace.workspace_name;

  const live = workspace.subscription_counts === true;
  const cancelling = live && workspace.cancel_at_period_end === true;
  const toCancel = live && !cancelling;
  if (toCancel && !contract.replaceSubscription) {
    return {
      status: "has_subscription",
      workspace: name,
      subscriptionStatus: workspace.subscription_status,
    };
  }
  if (toCancel) {
    // Checked before anything is granted, so a missing or wrong key changes nothing.
    if (!stripe || !stripeMode) return { status: "no_stripe_key", workspace: name };
    if ((stripeMode === "live") !== (workspace.livemode === true)) {
      return { status: "stripe_mode_mismatch", workspace: name };
    }
  }

  const row = (
    await call(client, "grant_program", {
      p_founder_email: contract.email,
      p_band: contract.band,
      p_teacher_cap: contract.cap,
      p_starts: contract.starts,
      p_ends: contract.ends,
      p_note: contract.note,
      p_contract_ref: contract.ref,
      p_created_by: CREATED_BY,
    })
  )?.[0];
  if (row?.status !== "granted") return { status: row?.status ?? "unknown", workspace: name };

  const granted = { status: "granted", expiresAt: row.expires_at, workspace: name };
  if (!live) return { ...granted, subscription: "none" };
  if (cancelling) return { ...granted, subscription: "already_cancelling" };
  try {
    await stripe.subscriptions.update(workspace.subscription_id, { cancel_at_period_end: true });
    return { ...granted, subscription: "cancelling" };
  } catch (error) {
    return {
      ...granted,
      subscription: "cancel_failed",
      subscriptionError: error instanceof Error ? error.message : String(error),
    };
  }
}

/** Moves the open contract's last day. `{ status, expiresAt }`. */
export async function extendContract(client, { email, ends }) {
  const row = (await call(client, "extend_program", { p_founder_email: email, p_ends: ends }))?.[0];
  return { status: row?.status ?? "unknown", expiresAt: row?.expires_at ?? null };
}

/** Revokes the workspace's Program trial and contract. Nothing is deleted. */
export async function revokeProgram(client, email) {
  const row = (await call(client, "revoke_program", { p_founder_email: email }))?.[0];
  return { status: row?.status ?? "unknown", grants: row?.grants_revoked ?? 0 };
}

/** Every Program trial and contract, newest first, as `list_program_grants` returns them. */
export async function listGrants(client) {
  return (await call(client, "list_program_grants")) ?? [];
}

// Days as the schools read them, in Mountain time (formatBillingDate's zone).
const DAY = new Intl.DateTimeFormat("en-CA", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  timeZone: "America/Denver",
});

function dayOf(iso) {
  return DAY.format(new Date(iso));
}

/** The last day a grant counts: the Mountain-time day of the instant before it expires. */
function lastDayOf(iso) {
  return DAY.format(new Date(new Date(iso).getTime() - 1));
}

/** One line per grant, for `list`. */
export function formatGrants(rows) {
  if (rows.length === 0) return "No Program trials or contracts yet.";
  return rows
    .map((row) => {
      const kind = row.kind === "program" ? "contract" : "trial   ";
      const who = row.founder_email ?? "(no founder)";
      const from = row.starts_on ?? dayOf(row.created_at);
      const to = row.expires_at ? ` to ${lastDayOf(row.expires_at)}` : "";
      const ref = row.contract_ref ? ` ref ${row.contract_ref}` : "";
      const note = row.note ? ` (${row.note})` : "";
      return (
        `${row.state.padEnd(7)} ${kind} ${who} "${row.workspace_name}" ` +
        `${row.teacher_cap} teachers ${from}${to}${ref}${note}`
      );
    })
    .join("\n");
}
