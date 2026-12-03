import { displayNameRule } from "@/lib/auth/displayName";
import { ACCOUNT_NAME_EMPTY } from "@/lib/auth/displayNameLimits";
import { parseInviteAddress } from "@/lib/workspace/inviteAddress";
import {
  DESTINATIONS,
  REASON_MAX_LENGTH,
  type AddPersonField,
  type Destination,
} from "./addPersonState";

export interface AddPersonInput {
  /** Lower case, trimmed, one plain address (the workspace invitation's rule). */
  email: string;
  /** Cleaned as every account name is (`displayNameRule`). */
  name: string;
  destination: Destination;
  /** Their own workspace only: why they get free access. Null for the shared workspace. */
  reason: string | null;
}

export type AddPersonParse =
  { ok: true; value: AddPersonInput } | { ok: false; field: AddPersonField; message: string };

export const ADD_PERSON_MESSAGES = {
  email: "Enter one email address, like name@school.edu.",
  nameEmpty: "Enter their name.",
  nameTooLong: "Use 80 characters or fewer for their name.",
  destination: "Choose where they go.",
  reasonEmpty: "Say why they get free access.",
  reasonTooLong: `Use ${REASON_MAX_LENGTH} characters or fewer for the reason.`,
} as const;

interface FormLike {
  get(name: string): unknown;
}

function cleanReason(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

/** Reads the Add a person form on the server. The first problem, field by field, is the answer. */
export function parseAddPersonForm(form: FormLike): AddPersonParse {
  const address = parseInviteAddress(form.get("email"));
  if (!address.ok) return { ok: false, field: "email", message: ADD_PERSON_MESSAGES.email };

  const name = displayNameRule.safeParse(form.get("name"));
  if (!name.success) {
    const empty = name.error.issues[0]?.message === ACCOUNT_NAME_EMPTY;
    return {
      ok: false,
      field: "name",
      message: empty ? ADD_PERSON_MESSAGES.nameEmpty : ADD_PERSON_MESSAGES.nameTooLong,
    };
  }

  const destination = DESTINATIONS.find((value) => value === form.get("destination"));
  if (!destination) {
    return { ok: false, field: "destination", message: ADD_PERSON_MESSAGES.destination };
  }

  let reason: string | null = null;
  if (destination === "own_workspace_free") {
    reason = cleanReason(form.get("reason"));
    if (!reason) return { ok: false, field: "reason", message: ADD_PERSON_MESSAGES.reasonEmpty };
    if ([...reason].length > REASON_MAX_LENGTH) {
      return { ok: false, field: "reason", message: ADD_PERSON_MESSAGES.reasonTooLong };
    }
  }

  return { ok: true, value: { email: address.email, name: name.data, destination, reason } };
}
