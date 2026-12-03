/**
 * The Add a person form's choices and answers, shared by the form (a client component) and its
 * Server Function. No zod here: the parser is `addPersonForm.ts`, kept off the browser.
 */

/** Where an added person goes. The values are `owner_add_person`'s destinations. */
export const DESTINATIONS = ["shared_workspace_teacher", "own_workspace_free"] as const;
export type Destination = (typeof DESTINATIONS)[number];

export const DESTINATION_LABELS: Record<Destination, string> = {
  shared_workspace_teacher: "Teacher in the shared LeaRN workspace",
  own_workspace_free: "Teacher with their own workspace and free access",
};

/** The longest reason the database keeps. */
export const REASON_MAX_LENGTH = 500;

export type AddPersonField = "email" | "name" | "destination" | "reason";

export type AddPersonState =
  | { status: "idle" }
  | { status: "error"; message: string; field?: AddPersonField }
  | {
      status: "added";
      /** The account added: what Send again is bound to. */
      profileId: string;
      email: string;
      destination: Destination;
      /** False: the account exists and is where it should be, but the invitation did not go. */
      emailSent: boolean;
    };

export const ADD_PERSON_IDLE: AddPersonState = { status: "idle" };

/** What Send again answers. */
export type ResendInviteState =
  { status: "idle" } | { status: "sent" } | { status: "error"; message: string };

/** What Send again says when it cannot send. */
export const RESEND_MESSAGES = {
  notFound: "That person could not be found. Reload the page.",
  failed: "The email did not send. Try again in a few minutes.",
} as const;
