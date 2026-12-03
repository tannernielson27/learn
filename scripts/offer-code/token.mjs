// The code a semester pass is bought with (#663, ADR 0020), and its digest. `SEM-XXXX-XXXX-XXXX`:
// twelve symbols of Crockford's base32 (no I, L, O or U, so nothing reads as something else),
// each drawn from the operating system's CSPRNG: 60 random bits. Short enough to read out or
// type from an email. Only the digest is sent to the database: SHA-256 of the canonical code,
// as 64 lower-case hex digits, which private.offer_code_digest computes the same way for a typed
// code (the pair is pinned in both tests).
import { createHash, randomInt } from "node:crypto";

export const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export const CODE_SYMBOLS = 12;
export const CODE_SHAPE = /^SEM-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/;

function grouped(body) {
  return `SEM-${body.slice(0, 4)}-${body.slice(4, 8)}-${body.slice(8, 12)}`;
}

/** A fresh code. */
export function newCode() {
  let body = "";
  for (let i = 0; i < CODE_SYMBOLS; i += 1) body += CROCKFORD[randomInt(CROCKFORD.length)];
  return grouped(body);
}

/**
 * The code as it is stored, from however it was typed: upper case, anything but letters and
 * digits dropped, the SEM prefix optional, O read as 0 and I and L as 1. Null for anything that
 * is not a code (a U, the wrong length).
 */
export function canonicalCode(value) {
  const compact = (value ?? "")
    .slice(0, 64)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
  let body;
  if (compact.length === 15 && compact.startsWith("SEM")) body = compact.slice(3);
  else if (compact.length === 12) body = compact;
  else return null;
  body = body.replace(/O/g, "0").replace(/[IL]/g, "1");
  return /^[0-9A-HJKMNP-TV-Z]{12}$/.test(body) ? grouped(body) : null;
}

/** The digest the database stores and looks a code up by, or null for a non-code. */
export function codeHash(value) {
  const code = canonicalCode(value);
  return code === null ? null : createHash("sha256").update(code, "utf8").digest("hex");
}
