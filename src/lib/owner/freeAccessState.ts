/**
 * Free access on the People page (#689, ADR 0021 §7): the four actions, what each dialog asks and
 * says, which a founder's row offers, the form's parsing, and how the Free access list words a
 * grant. Shared by the dialog (a client component) and its Server Function, so no server-only
 * import here. Owner-only words (ADR 0021, docs/glossary.md): a teacher or a student never sees
 * them.
 */
import { formatBillingLastDay } from "@/lib/billing/billingCopy";

export const FREE_ACCESS_ACTIONS = [
  "give_access",
  "give_program",
  "extend_program",
  "revoke",
] as const;
export type FreeAccessActionKind = (typeof FREE_ACCESS_ACTIONS)[number];

export function isFreeAccessAction(value: unknown): value is FreeAccessActionKind {
  return FREE_ACCESS_ACTIONS.some((action) => action === value);
}

/** Beta and grandfathered are given here; exempt never is. */
export const ACCESS_KINDS = ["beta", "grandfathered"] as const;
export type AccessKind = (typeof ACCESS_KINDS)[number];

export const PROGRAM_KINDS = ["program_trial", "program"] as const;
export type ProgramKind = (typeof PROGRAM_KINDS)[number];

/** #664's bands: S 15, M 40, L 80 teachers, XL a cap of 1 to 500. */
export const PROGRAM_BANDS = ["S", "M", "L", "XL"] as const;
export type ProgramBand = (typeof PROGRAM_BANDS)[number];

export const BAND_CAPS: Record<Exclude<ProgramBand, "XL">, number> = { S: 15, M: 40, L: 80 };

/** The fields a dialog can mark. */
export type FreeAccessField =
  "kind" | "ends_on" | "starts_on" | "band" | "teacher_cap" | "contract_ref" | "reason";

/** The answer under a row: a plain sentence, for the action just confirmed. */
export type FreeAccessState =
  | { status: "idle" }
  | {
      status: "done" | "error";
      action: FreeAccessActionKind;
      message: string;
      field?: FreeAccessField;
    };

export const FREE_ACCESS_IDLE: FreeAccessState = { status: "idle" };

export type FreeAccessAnswer = Exclude<FreeAccessState, { status: "idle" }>;

/** A workspace's active grant, as the row and the list need it. */
export interface FreeGrantSummary {
  grantId: string;
  kind: string;
  expiresAt: string | null;
  teacherCap: number | null;
}

/** One active grant on the Free access list (`owner_list_free_access`). */
export interface FreeGrant {
  grantId: string;
  orgId: string;
  workspaceName: string;
  founderProfileId: string | null;
  founderEmail: string | null;
  kind: string;
  teacherCap: number | null;
  expiresAt: string | null;
  grantedBy: string | null;
  reason: string | null;
  contractRef: string | null;
}

/** The buttons a Free access list row offers: Extend for a contract with a founder, and Revoke. */
export function grantActionsFor(grant: FreeGrant): FreeAccessActionKind[] {
  const actions: FreeAccessActionKind[] = [];
  if (grant.kind === "program" && grant.founderProfileId) actions.push("extend_program");
  if (grant.kind !== "semester") actions.push("revoke");
  return actions;
}

/** Whom a row's free access actions are for: the person who started the workspace. */
export interface FreeAccessTarget {
  profileId: string;
  /** Their name, or their address when they have none. */
  name: string;
  email: string;
  workspaceName: string;
  /** The workspace's active grant from the Free access list, if it has one. */
  grant: FreeGrantSummary | null;
}

export const KIND_WORDS: Record<string, string> = {
  exempt: "Free access",
  grandfathered: "Free access (grandfathered)",
  beta: "Beta access",
  semester: "Semester pass",
  program_trial: "Program trial",
  program: "Program",
};

export function kindLabel(kind: string): string {
  return KIND_WORDS[kind] ?? "Free access";
}

/** "Through 31 March 2031", or "No end date". */
export function endsLabel(expiresAt: string | null): string {
  const day = formatBillingLastDay(expiresAt);
  return day ? `Through ${day}` : "No end date";
}

/** Who gave a grant, from its granted_by: never an id. */
export function grantedByLabel(grantedBy: string | null): string {
  const value = grantedBy ?? "";
  if (value.startsWith("owner:") || value.startsWith("program:owner:"))
    return "An owner, on People";
  if (value.startsWith("beta_pass:")) return "A beta pass link";
  if (value.startsWith("program:")) return "The Program script";
  if (value === "migration") return "When billing started";
  return "Not recorded";
}

/** The buttons a founder's row offers, in this order. */
export function freeAccessActionsFor(target: FreeAccessTarget): FreeAccessActionKind[] {
  const kind = target.grant?.kind ?? null;
  const actions: FreeAccessActionKind[] = [];
  if (kind === null) actions.push("give_access");
  if (kind !== "program" && kind !== "semester") actions.push("give_program");
  if (kind === "program") actions.push("extend_program");
  if (kind !== null && kind !== "semester") actions.push("revoke");
  return actions;
}

export interface FreeAccessWords {
  /** The button on the row. */
  button: string;
  /** The dialog's question. */
  title: (target: Pick<FreeAccessTarget, "name" | "workspaceName">) => string;
  /** What confirming does. */
  description: string;
  /** The confirm button: what the move is, never just "OK". */
  confirm: string;
}

export const FREE_ACCESS_WORDS: Record<FreeAccessActionKind, FreeAccessWords> = {
  give_access: {
    button: "Give free access",
    title: (t) => `Give ${t.workspaceName} free access?`,
    description:
      "Every teacher in the workspace can use LeaRN without paying, with up to 10 teachers, until the end date or until you revoke it. The person who started it gets an email.",
    confirm: "Give free access",
  },
  give_program: {
    button: "Give a Program",
    title: (t) => `Give ${t.workspaceName} a Program?`,
    description:
      "A Program trial lasts 30 days and is given once per workspace. A Program runs to the contract's last day and replaces an open trial. The person who started the workspace gets an email.",
    confirm: "Give the Program",
  },
  extend_program: {
    button: "Extend",
    title: (t) => `Extend ${t.workspaceName}'s Program?`,
    description:
      "The contract runs to the new last day. Nothing else changes. The person who started the workspace gets an email.",
    confirm: "Extend the Program",
  },
  revoke: {
    button: "Revoke",
    title: (t) => `Revoke ${t.workspaceName}'s free access?`,
    description:
      "The workspace loses this free access now. Nothing in it is deleted. A Program and its trial end together. No email is sent unless you tick Tell them.",
    confirm: "Revoke",
  },
};

/** What a confirmed dialog asks for, parsed. */
export type FreeAccessInput =
  | {
      action: "give_access";
      profileId: string;
      kind: AccessKind;
      reason: string;
      endsOn: string | null;
    }
  | {
      action: "give_program";
      profileId: string;
      kind: ProgramKind;
      band: ProgramBand;
      teacherCap: number | null;
      startsOn: string | null;
      endsOn: string | null;
      contractRef: string | null;
      reason: string | null;
    }
  | { action: "extend_program"; profileId: string; endsOn: string }
  | { action: "revoke"; grantId: string; reason: string | null; tellThem: boolean };

export type ParsedFreeAccess =
  | { ok: true; value: FreeAccessInput }
  | { ok: false; action: FreeAccessActionKind; field?: FreeAccessField; message: string };

export const FREE_ACCESS_FIELD_MESSAGES = {
  kind: "Choose what to give.",
  reason: "Say why, in up to 500 characters.",
  reasonTooLong: "Keep the reason to 500 characters.",
  endsOn: "Give the last day as a date.",
  endsOnNeeded: "Give the contract's last day.",
  startsOn: "Give the first day as a date.",
  band: "Choose a band: S, M, L or XL.",
  teacherCap: "For XL, give a number of teachers from 1 to 500.",
  contractRef: "Give the contract's reference, an invoice number or a note, up to 200 characters.",
  notFound: "That could not be found. Reload the page.",
} as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

function text(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

/** A real calendar day, "2031-03-31", or null. */
export function parseDay(value: string): string | null {
  if (!DAY.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : null;
}

/** Reads the dialog's form. Says which field is wrong, in a sentence. */
export function parseFreeAccessForm(formData: FormData): ParsedFreeAccess {
  const action = formData.get("action");
  if (!isFreeAccessAction(action)) {
    return { ok: false, action: "give_access", message: FREE_ACCESS_FIELD_MESSAGES.notFound };
  }
  const fail = (message: string, field?: FreeAccessField): ParsedFreeAccess => ({
    ok: false,
    action,
    message,
    ...(field ? { field } : {}),
  });

  const reason = text(formData, "reason");
  if (reason.length > 500) return fail(FREE_ACCESS_FIELD_MESSAGES.reasonTooLong, "reason");
  const endsRaw = text(formData, "ends_on");
  const endsOn = endsRaw ? parseDay(endsRaw) : null;
  if (endsRaw && !endsOn) return fail(FREE_ACCESS_FIELD_MESSAGES.endsOn, "ends_on");

  if (action === "revoke") {
    const grantId = text(formData, "grant_id");
    if (!UUID.test(grantId)) return fail(FREE_ACCESS_FIELD_MESSAGES.notFound);
    return {
      ok: true,
      value: {
        action,
        grantId,
        reason: reason || null,
        tellThem: formData.get("tell_them") === "on",
      },
    };
  }

  const profileId = text(formData, "profile_id");
  if (!UUID.test(profileId)) return fail(FREE_ACCESS_FIELD_MESSAGES.notFound);

  if (action === "extend_program") {
    if (!endsOn) return fail(FREE_ACCESS_FIELD_MESSAGES.endsOnNeeded, "ends_on");
    return { ok: true, value: { action, profileId, endsOn } };
  }

  const kind = text(formData, "kind");
  if (action === "give_access") {
    const accessKind = ACCESS_KINDS.find((value) => value === kind);
    if (!accessKind) return fail(FREE_ACCESS_FIELD_MESSAGES.kind, "kind");
    if (!reason) return fail(FREE_ACCESS_FIELD_MESSAGES.reason, "reason");
    return { ok: true, value: { action, profileId, kind: accessKind, reason, endsOn } };
  }

  const programKind = PROGRAM_KINDS.find((value) => value === kind);
  if (!programKind) return fail(FREE_ACCESS_FIELD_MESSAGES.kind, "kind");
  const band = PROGRAM_BANDS.find((value) => value === text(formData, "band").toUpperCase());
  if (!band) return fail(FREE_ACCESS_FIELD_MESSAGES.band, "band");
  let teacherCap: number | null = null;
  if (band === "XL") {
    const cap = text(formData, "teacher_cap");
    teacherCap = /^\d{1,3}$/.test(cap) ? Number(cap) : NaN;
    if (!(teacherCap >= 1 && teacherCap <= 500)) {
      return fail(FREE_ACCESS_FIELD_MESSAGES.teacherCap, "teacher_cap");
    }
  }

  if (programKind === "program_trial") {
    return {
      ok: true,
      value: {
        action,
        profileId,
        kind: programKind,
        band,
        teacherCap,
        startsOn: null,
        endsOn: null,
        contractRef: null,
        reason: reason || null,
      },
    };
  }

  const startsRaw = text(formData, "starts_on");
  const startsOn = startsRaw ? parseDay(startsRaw) : null;
  if (startsRaw && !startsOn) return fail(FREE_ACCESS_FIELD_MESSAGES.startsOn, "starts_on");
  if (!endsOn) return fail(FREE_ACCESS_FIELD_MESSAGES.endsOnNeeded, "ends_on");
  const contractRef = text(formData, "contract_ref");
  if (!contractRef || contractRef.length > 200) {
    return fail(FREE_ACCESS_FIELD_MESSAGES.contractRef, "contract_ref");
  }
  return {
    ok: true,
    value: {
      action,
      profileId,
      kind: programKind,
      band,
      teacherCap,
      startsOn,
      endsOn,
      contractRef,
      reason: reason || null,
    },
  };
}
