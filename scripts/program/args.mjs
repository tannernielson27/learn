// What `scripts/program.mjs` was asked to do (#664, ADR 0020). Pure, so the rules are tested.

export const USAGE = [
  "Usage:",
  '  node --env-file=.env.local scripts/program.mjs trial <founder-email> --band S|M|L|XL [--cap N] [--note "<note>"]',
  "  node --env-file=.env.local scripts/program.mjs contract <founder-email> --band S|M|L|XL [--cap N]",
  '      --starts YYYY-MM-DD --ends YYYY-MM-DD --ref "<contract ref>" [--note "<note>"] [--replace-subscription]',
  "  node --env-file=.env.local scripts/program.mjs extend <founder-email> --ends YYYY-MM-DD",
  "  node --env-file=.env.local scripts/program.mjs list",
  "  node --env-file=.env.local scripts/program.mjs revoke <founder-email>",
  "",
  "Bands: S 15 teachers, M 40, L 80, XL --cap N (1 to 500).",
].join("\n");

export const BAND_CAPS = { S: 15, M: 40, L: 80 };
const NOTE_MAX = 500;
const REF_MAX = 200;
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
};
const SWITCHES = new Set(["replace-subscription"]);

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
    if (value === undefined || value.startsWith("--")) return { error: `--${name} needs a value.` };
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

/**
 * - `{ command: "trial", email, band, cap, note }`
 * - `{ command: "contract", email, band, cap, starts, ends, ref, note, replaceSubscription }`
 * - `{ command: "extend", email, ends }`, `{ command: "list" }`, `{ command: "revoke", email }`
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
