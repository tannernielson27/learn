// What `scripts/program.mjs` was asked to do (#664, #666, ADR 0020). Pure, so the rules are tested.

import { programNet } from "./invoice.mjs";

export const USAGE = [
  "Usage:",
  '  node --env-file=.env.local scripts/program.mjs trial <founder-email> --band S|M|L|XL [--cap N] [--note "<note>"]',
  "  node --env-file=.env.local scripts/program.mjs contract <founder-email> --band S|M|L|XL [--cap N]",
  '      --starts YYYY-MM-DD --ends YYYY-MM-DD --ref "<contract ref>" [--note "<note>"] [--replace-subscription]',
  "  node --env-file=.env.local scripts/program.mjs extend <founder-email> --ends YYYY-MM-DD",
  "  node --env-file=.env.local scripts/program.mjs list",
  "  node --env-file=.env.local scripts/program.mjs revoke <founder-email>",
  "  node --env-file=.env.local scripts/program.mjs invoice <founder-email> --band S|M|L|XL",
  "      [--amount <cents>, XL only] [--discount founding,multi_year_2,...] [--po PO-123]",
  "      [--term-start YYYY-MM-DD] [--send]",
  "",
  "Bands: S 15 teachers, M 40, L 80, XL --cap N (1 to 500).",
  "Discounts: founding, multi_year_2, multi_year_3, sign_by_5, sign_by_10, pilot, small_program.",
  "invoice drafts in Stripe; only --send finalizes it and emails it to the school.",
].join("\n");

export const BAND_CAPS = { S: 15, M: 40, L: 80 };
const NOTE_MAX = 500;
const REF_MAX = 200;
// Stripe's limit on an invoice custom field's value.
const PO_MAX = 140;
// The database decides who a founder is (program_founder_org); this only catches a slip, such as
// a band where the address should be.
const LOOKS_LIKE_ADDRESS = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

// The flags each command takes. `--replace-subscription` is the one without a value.
const FLAGS = {
  trial: ["band", "cap", "note"],
  contract: ["band", "cap", "starts", "ends", "ref", "note", "replace-subscription"],
  extend: ["ends"],
  revoke: [],
  invoice: ["band", "amount", "discount", "po", "term-start", "send"],
};
const SWITCHES = new Set(["replace-subscription", "send"]);

/** A real calendar day written YYYY-MM-DD. */
export function isDay(value) {
  const match = DATE.exec(value ?? "");
  if (!match) return false;
  const [, y, m, d] = match.map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

/** `{ address, flags }` or `{ error }`. */
function split(command, rest) {
  const words = [];
  const flags = {};
  for (let i = 0; i < rest.length; i++) {
    const word = rest[i];
    if (!word.startsWith("--")) {
      words.push(word);
      continue;
    }
    const eq = word.indexOf("=");
    const name = word.slice(2, eq === -1 ? undefined : eq);
    if (!FLAGS[command].includes(name)) return { error: `${command} does not take --${name}.` };
    if (name in flags) return { error: `--${name} is given twice.` };
    if (SWITCHES.has(name)) {
      if (eq !== -1) return { error: `--${name} takes no value.` };
      flags[name] = true;
      continue;
    }
    const value = eq === -1 ? rest[++i] : word.slice(eq + 1);
    if (value === undefined || value.startsWith("--") || value.trim() === "") {
      return { error: `--${name} needs a value.` };
    }
    flags[name] = value.trim();
  }
  if (words.length !== 1) return { error: `${command} takes one founder's address.` };
  const email = words[0].trim();
  if (!LOOKS_LIKE_ADDRESS.test(email)) return { error: `"${email}" is not an email address.` };
  return { email: email.toLowerCase(), flags };
}

/** `{ band, cap }` or `{ error }`. */
function bandOf(flags) {
  if (!flags.band) return { error: "Give a band: --band S, M, L or XL." };
  const band = flags.band.toUpperCase();
  if (band === "XL") {
    const cap = /^\d+$/.test(flags.cap ?? "") ? Number(flags.cap) : NaN;
    if (!(cap >= 1 && cap <= 500)) {
      return { error: "XL needs --cap, a whole number of teachers from 1 to 500." };
    }
    return { band, cap };
  }
  if (!(band in BAND_CAPS)) return { error: `"${flags.band}" is not a band: S, M, L or XL.` };
  if (flags.cap !== undefined) {
    return { error: "--cap is only for XL. S is 15 teachers, M 40 and L 80." };
  }
  return { band, cap: null };
}

/** `{ note }` (null for none) or `{ error }`. */
function noteOf(flags) {
  const note = flags.note || null;
  if (note && note.length > NOTE_MAX) return { error: `The note is over ${NOTE_MAX} characters.` };
  return { note };
}

/** `{ day }` or `{ error }`. */
function dayOf(flags, name, what) {
  const value = flags[name];
  if (!value) return { error: `Give ${what}: --${name} YYYY-MM-DD.` };
  if (!isDay(value)) return { error: `"${value}" is not a date. Write it YYYY-MM-DD.` };
  return { day: value };
}

/** `parseArgs` for `invoice`. */
function invoiceOf(email, flags) {
  if (!flags.band) return { error: "Give a band: --band S, M, L or XL." };
  const band = flags.band.toUpperCase();
  if (band !== "XL" && !(band in BAND_CAPS)) {
    return { error: `"${flags.band}" is not a band: S, M, L or XL.` };
  }
  let amount = null;
  if (flags.amount !== undefined) {
    if (!/^\d+$/.test(flags.amount) || Number(flags.amount) <= 0) {
      return { error: "--amount is a whole number of US cents, such as 950000 for $9,500." };
    }
    amount = Number(flags.amount);
  }
  const discounts = flags.discount
    ? flags.discount
        .split(",")
        .map((code) => code.trim().toLowerCase())
        .filter(Boolean)
    : [];
  const priced = programNet({ band, amount, discounts });
  if (!priced.ok) return { error: priced.error };
  const po = flags.po || null;
  if (po && po.length > PO_MAX) return { error: `The PO number is over ${PO_MAX} characters.` };
  let termStart = null;
  if (flags["term-start"] !== undefined) {
    const day = dayOf(flags, "term-start", "the term's first day");
    if (day.error) return day;
    termStart = day.day;
  }
  return {
    command: "invoice",
    email,
    band,
    amount,
    discounts,
    po,
    termStart,
    send: flags.send === true,
  };
}

/**
 * - `{ command: "trial", email, band, cap, note }`
 * - `{ command: "contract", email, band, cap, starts, ends, ref, note, replaceSubscription }`
 * - `{ command: "extend", email, ends }`, `{ command: "list" }`, `{ command: "revoke", email }`
 * - `{ command: "invoice", email, band, amount, discounts, po, termStart, send }`, already
 *   checked against the discount playbook (`programNet`)
 * - `{ error }` with a sentence for anything else.
 */
export function parseArgs(argv) {
  const [command, ...rest] = argv;
  if (command === "list") {
    return rest.length === 0 ? { command } : { error: "list takes nothing more." };
  }
  if (!command) return { error: "Name a command." };
  if (!(command in FLAGS)) return { error: `Unknown command "${command}".` };

  const parsed = split(command, rest);
  if (parsed.error) return parsed;
  const { email, flags } = parsed;

  if (command === "revoke") return { command, email };

  if (command === "invoice") return invoiceOf(email, flags);

  if (command === "extend") {
    const ends = dayOf(flags, "ends", "the contract's new last day");
    return ends.error ? ends : { command, email, ends: ends.day };
  }

  const band = bandOf(flags);
  if (band.error) return band;
  const note = noteOf(flags);
  if (note.error) return note;

  if (command === "trial")
    return { command, email, band: band.band, cap: band.cap, note: note.note };

  const starts = dayOf(flags, "starts", "the contract's first day");
  if (starts.error) return starts;
  const ends = dayOf(flags, "ends", "the contract's last day");
  if (ends.error) return ends;
  // Both are YYYY-MM-DD, so they compare as text.
  if (ends.day <= starts.day) return { error: "The contract must end after it starts." };
  const ref = flags.ref || null;
  if (!ref) return { error: "Give the contract reference: --ref <invoice id or note>." };
  if (ref.length > REF_MAX) {
    return { error: `The contract reference is over ${REF_MAX} characters.` };
  }
  return {
    command,
    email,
    band: band.band,
    cap: band.cap,
    starts: starts.day,
    ends: ends.day,
    ref,
    note: note.note,
    replaceSubscription: flags["replace-subscription"] === true,
  };
}
