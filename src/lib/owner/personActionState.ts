/**
 * The per-person actions on the People page (#688): their names, what each confirm step says, and
 * the answers. Shared by the row's buttons (a client component) and their Server Function, so no
 * server-only import here. Owner-only words (ADR 0021): a teacher or a student never sees them.
 */

export const PERSON_ACTIONS = [
  "resend_invite",
  "sign_in_link",
  "password_reset",
  "make_admin",
  "make_teacher",
  "remove_from_shared",
  "clear_do_not_send",
] as const;
export type PersonActionKind = (typeof PERSON_ACTIONS)[number];

export function isPersonAction(value: unknown): value is PersonActionKind {
  return PERSON_ACTIONS.some((action) => action === value);
}

/** The answer under a row: a plain sentence, for the action that was just confirmed. */
export type PersonActionState =
  { status: "idle" } | { status: "done" | "error"; action: PersonActionKind; message: string };

export const PERSON_ACTION_IDLE: PersonActionState = { status: "idle" };

/** What an action answers: never idle. */
export type PersonActionAnswer = Exclude<PersonActionState, { status: "idle" }>;

/** The row as the buttons need it. Names and addresses are text, drawn as text. */
export interface PersonSummary {
  profileId: string;
  /** Their name, or their address when they have none. */
  name: string;
  email: string;
  role: "instructor" | "admin" | "student" | null;
  /** They teach in the shared LeaRN workspace (not one of their own). */
  inSharedWorkspace: boolean;
  /** Their latest email bounced, was marked as spam, or was not sent because of the list. */
  mayBeSuppressed: boolean;
}

export interface PersonActionWords {
  /** The button on the row. */
  button: string;
  /** The confirm step's question. */
  title: (person: PersonSummary) => string;
  /** What confirming does. */
  description: (person: PersonSummary) => string;
  /** The confirm button: what the move is, never just "OK". */
  confirm: string;
}

export const PERSON_ACTION_WORDS: Record<PersonActionKind, PersonActionWords> = {
  resend_invite: {
    button: "Resend invite",
    title: (p) => `Send ${p.name} the invitation again?`,
    description: (p) =>
      `${p.email} gets a new invitation with a link that signs them in and asks them to choose a password. Earlier links stop working.`,
    confirm: "Send the invitation",
  },
  sign_in_link: {
    button: "Send sign-in link",
    title: (p) => `Send ${p.name} a sign-in link?`,
    description: (p) =>
      `${p.email} gets a link that signs them in once, within the hour. Nothing else changes.`,
    confirm: "Send sign-in link",
  },
  password_reset: {
    button: "Send password reset",
    title: (p) => `Send ${p.name} a password reset?`,
    description: (p) =>
      `${p.email} gets a link that signs them in and asks them to choose a new password. Their old password works until they do.`,
    confirm: "Send password reset",
  },
  make_admin: {
    button: "Make admin",
    title: (p) => `Make ${p.name} an admin?`,
    description: () =>
      "An admin is a teacher in the same workspace. Nothing they can do or see changes today.",
    confirm: "Make admin",
  },
  make_teacher: {
    button: "Make teacher",
    title: (p) => `Make ${p.name} a teacher?`,
    description: () =>
      "They stay in their workspace with everything in it. The last admin of a workspace stays an admin.",
    confirm: "Make teacher",
  },
  remove_from_shared: {
    button: "Remove from the shared workspace",
    title: (p) => `Remove ${p.name} from the shared workspace?`,
    description: () =>
      "They get a new, empty workspace of their own and lose access to everything in the shared one. What they made stays there. A live session they are running ends, and they are signed out everywhere.",
    confirm: "Remove from workspace",
  },
  clear_do_not_send: {
    button: "Clear do-not-send",
    title: (p) => `Take ${p.email} off the do-not-send list?`,
    description: () =>
      "LeaRN emails this address again. Only do this once the address has been fixed, or the next email may bounce too.",
    confirm: "Clear do-not-send",
  },
};

/** Which actions a row offers, in this order. */
export function actionsFor(person: PersonSummary): PersonActionKind[] {
  const teacher = person.role === "instructor" || person.role === "admin";
  const actions: PersonActionKind[] = [];
  if (teacher) actions.push("resend_invite");
  actions.push("sign_in_link", "password_reset");
  if (person.role === "instructor") actions.push("make_admin");
  if (person.role === "admin") actions.push("make_teacher");
  if (person.role === "instructor" && person.inSharedWorkspace) actions.push("remove_from_shared");
  if (person.mayBeSuppressed) actions.push("clear_do_not_send");
  return actions;
}

/** One line of the History panel. `at` is an ISO time, shown in the viewer's own zone. */
export interface HistoryEntry {
  at: string;
  text: string;
}

export type PersonHistoryState =
  { status: "loaded"; entries: HistoryEntry[] } | { status: "error"; message: string };

export const HISTORY_FAILED = "The history could not be loaded. Try again.";
