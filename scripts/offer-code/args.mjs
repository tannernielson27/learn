// What `scripts/offer-code.mjs` was asked to do (#663). Pure, so the rules are tested.
import { canonicalCode } from "./token.mjs";

export const OFFERS = ["individual_semester", "team_semester"];

export const USAGE = [
  "Usage:",
  "  node --env-file=.env.local scripts/offer-code.mjs issue --offer individual_semester|team_semester",
  '                                                       [--email <address>] [--note "<note>"]',
  "  node --env-file=.env.local scripts/offer-code.mjs list",
  "  node --env-file=.env.local scripts/offer-code.mjs revoke <id|code>",
].join("\n");

const NOTE_MAX = 500;
// The database decides what an address is (issue_offer_code); this only catches a slip.
const LOOKS_LIKE_ADDRESS = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISSUE_OPTIONS = ["--offer", "--email", "--note"];

function readOptions(rest) {
  const options = {};
  for (let i = 0; i < rest.length; i += 2) {
    const name = rest[i];
    if (!ISSUE_OPTIONS.includes(name)) return { error: `Unknown option "${name}".` };
    if (name in options) return { error: `${name} is given twice.` };
    if (i + 1 >= rest.length) return { error: `${name} needs a value.` };
    options[name] = rest[i + 1].trim();
  }
  return { options };
}

/**
 * - `{ command: "issue", offer, email, note }` (email and note null when not given),
 *   `{ command: "list" }`, `{ command: "revoke", id, code }` (one of the two set)
 * - `{ error }` with a sentence for anything else.
 */
export function parseArgs(argv) {
  const [command, ...rest] = argv;
  if (command === "list") {
    return rest.length === 0 ? { command } : { error: "list takes nothing more." };
  }
  if (command === "issue") {
    const read = readOptions(rest);
    if (read.error) return read;
    const { options } = read;
    const offer = options["--offer"];
    if (!OFFERS.includes(offer)) return { error: `--offer must be ${OFFERS.join(" or ")}.` };
    const email = options["--email"] === undefined ? null : options["--email"].toLowerCase();
    if (email !== null && !LOOKS_LIKE_ADDRESS.test(email)) {
      return { error: `"${email}" is not an email address.` };
    }
    const note = options["--note"] === undefined ? null : options["--note"];
    if (note !== null && !note) return { error: "--note is empty." };
    if (note !== null && note.length > NOTE_MAX) {
      return { error: `The note is over ${NOTE_MAX} characters.` };
    }
    return { command, offer, email, note };
  }
  if (command === "revoke") {
    if (rest.length !== 1) return { error: "revoke takes one id or one code." };
    const value = rest[0].trim();
    if (UUID.test(value)) return { command, id: value.toLowerCase(), code: null };
    const code = canonicalCode(value);
    if (code) return { command, id: null, code };
    return { error: `"${value}" is neither a code's id nor a code.` };
  }
  return { error: command ? `Unknown command "${command}".` : "Name a command." };
}
