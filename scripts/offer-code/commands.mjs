// The three things `scripts/offer-code.mjs` does (#663), each through one service-role function.
// A client is handed in, so a test (or the e2e suite) issues codes with the same code the owner
// runs.
import { codeHash, newCode } from "./token.mjs";

function failure(name, error) {
  return new Error(`${name} failed (${error.code ?? "no code"}): ${error.message}`);
}

/**
 * Issues a code. Answers `{ status: "issued", code, expiresAt }` or `{ status, code: null }` for
 * a refusal. The return value is the only place the code ever appears: it is never sent to the
 * database, never logged, and returned once.
 */
export async function issueCode(
  client,
  { offer, email, note, createdBy = "scripts/offer-code.mjs" },
) {
  const code = newCode();
  const { data, error } = await client.rpc("issue_offer_code", {
    p_code_hash: codeHash(code),
    p_offer: offer,
    p_email: email,
    p_note: note,
    p_created_by: createdBy,
  });
  if (error) throw failure("issue_offer_code", error);
  const row = data?.[0];
  if (row?.status !== "issued") return { status: row?.status ?? "unknown", code: null };
  return { status: "issued", code, codeId: row.code_id, expiresAt: row.expires_at };
}

/** Every code, newest first, as `list_offer_codes` returns them. */
export async function listCodes(client) {
  const { data, error } = await client.rpc("list_offer_codes");
  if (error) throw failure("list_offer_codes", error);
  return data ?? [];
}

/** Revokes an unused code by its id or by the code; answers how many were revoked (0 or 1). */
export async function revokeCode(client, { id, code }) {
  const { data, error } = await client.rpc("revoke_offer_code", {
    p_id: id,
    p_code_hash: code ? codeHash(code) : null,
  });
  if (error) throw failure("revoke_offer_code", error);
  return data?.[0]?.revoked ?? 0;
}

/** One line per code, for `list`. No digest and no code: neither is stored anywhere readable. */
export function formatCodes(rows) {
  if (rows.length === 0) return "No codes yet.";
  return rows
    .map((row) => {
      const when = (row.used_at ?? row.created_at).slice(0, 10);
      const who = row.email ?? "any address";
      const where = row.workspace_name ? ` "${row.workspace_name}"` : "";
      const pass = row.used_at ? (row.grant_active ? " pass on" : " pass off") : "";
      const note = row.note ? ` (${row.note})` : "";
      return `${row.state.padEnd(8)} ${row.offer.padEnd(19)} ${who} ${when}${where}${pass}${note} ${row.id}`;
    })
    .join("\n");
}
