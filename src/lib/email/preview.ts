/**
 * Every message LeaRN sends, rendered with sample data for `/gallery/email` (#268). The gallery
 * is closed on production, and nothing here is real: the link host is `learn.example`, the token
 * is a made-up string, and the dates are fixed so the preview looks the same on every run.
 */
import { assignmentLink, renderReminderEmail, reminderLayout } from "@/lib/reminders/reminderEmail";
import type { ReminderContent } from "@/lib/reminders/reminderEmail";
import { renderEmailBody } from "./layout";
import type { Destination } from "@/lib/owner/addPersonState";
import type { DigestContent } from "@/lib/ownerDigest/digest";
import {
  freeAccessEmail,
  renderFreeAccessEmail,
  type FreeAccessEmailContent,
} from "./templates/freeAccess";
import {
  ownerAccountLinkEmail,
  renderOwnerAccountLinkEmail,
  type AccountLinkKind,
} from "./templates/ownerAccountLink";
import { ownerDigestEmail, renderOwnerDigestEmail } from "./templates/ownerDigest";
import { ownerInviteEmail, renderOwnerInviteEmail } from "./templates/ownerInvite";
import { classInviteEmail, renderClassInviteEmail } from "./templates/classInvite";
import {
  emailChangeCurrentEmail,
  emailChangedEmail,
  emailChangeNewEmail,
  renderEmailChangeCurrentEmail,
  renderEmailChangedEmail,
  renderEmailChangeNewEmail,
} from "./templates/emailChange";
import { magicLinkEmail, renderSignInEmail, SAMPLE_SIGN_IN_CODE } from "./templates/magicLink";
import { renderResetPasswordEmail, resetPasswordEmail } from "./templates/passwordReset";
import { renderWelcomeEmail, welcomeEmail, type WelcomeRole } from "./templates/welcome";
import {
  renderWorkspaceInviteEmail,
  workspaceInviteEmail,
  type WorkspaceInviteContent,
} from "./templates/workspaceInvite";

export interface EmailPreview {
  id:
    | "magic-link"
    | "password-reset"
    | "class-invite"
    | "welcome-student"
    | "welcome-teacher"
    | "workspace-invite"
    | "owner-invite-shared"
    | "owner-invite-own"
    | "owner-sign-in-link"
    | "owner-password-reset"
    | "owner-digest"
    | "free-access-given"
    | "program-given"
    | "free-access-ended"
    | "reminder-opened"
    | "reminder-closing-soon"
    | "email-change-current"
    | "email-change-new"
    | "email-changed";
  name: string;
  subject: string;
  /** The layout table, escaped, for rendering inside the preview page. */
  bodyHtml: string;
  /** The plain-text part. Every message is the app's own since #686, so each has one. */
  text: string;
}

const ORIGIN = "https://learn.example";
const SAMPLE_SIGN_IN_LINK = `${ORIGIN}/auth/confirm?next=%2Fauthor&token_hash=sample-token-hash&type=email`;
const SAMPLE_RESET_LINK = `${ORIGIN}/auth/confirm?next=%2Faccount%2Fpassword%3Fnext%3D%252Fauthor&token_hash=sample-token-hash&type=email`;
const SAMPLE_EMAIL_CHANGE_LINK = `${ORIGIN}/auth/confirm?next=%2Faccount&token_hash=sample-token-hash&type=email_change`;
const SAMPLE_NEW_ADDRESS = "new.address@learn.example";
const SAMPLE_INVITE_LINK = `${ORIGIN}/auth/confirm?next=%2Flearn&token_hash=sample-token-hash&type=email`;

const SAMPLE_REMINDER = {
  title: "Week 5: Heart failure & fluid balance",
  className: "NURS 301 Adult Health",
  // 17:00 in Denver on Thursday, September 24, seen from the evening before.
  closesAt: "2026-09-24T23:00:00Z",
  timeZone: "America/Denver",
  link: assignmentLink(ORIGIN, "00000000-0000-4000-8000-000000000268"),
  now: new Date("2026-09-23T23:00:00Z"),
} as const;

function reminderPreview(
  id: EmailPreview["id"],
  name: string,
  kind: ReminderContent["kind"],
): EmailPreview {
  const content: ReminderContent = { ...SAMPLE_REMINDER, kind };
  const rendered = renderReminderEmail(content);
  return {
    id,
    name,
    subject: rendered.subject,
    bodyHtml: renderEmailBody(reminderLayout(content)),
    text: rendered.text,
  };
}

function welcomePreview(
  id: EmailPreview["id"],
  name: string,
  role: WelcomeRole,
  next: string,
): EmailPreview {
  const link = `${ORIGIN}/auth/confirm?next=${encodeURIComponent(next)}&token_hash=sample-token-hash&type=email`;
  const rendered = renderWelcomeEmail(role, link);
  return {
    id,
    name,
    subject: rendered.subject,
    bodyHtml: renderEmailBody(welcomeEmail(role, link)),
    text: rendered.text,
  };
}

// The name carries an ampersand and quotes, so the preview shows the escaping at work.
const SAMPLE_WORKSPACE_INVITE: WorkspaceInviteContent = {
  workspaceName: `Adult Health & "Pharm" team`,
  inviterEmail: "ada.lovelace@learn.example",
  link: `${ORIGIN}/w/sample-invite-token-0123456789ab`,
};

function workspaceInvitePreview(): EmailPreview {
  const rendered = renderWorkspaceInviteEmail(SAMPLE_WORKSPACE_INVITE);
  return {
    id: "workspace-invite",
    name: "Workspace invitation",
    subject: rendered.subject,
    bodyHtml: renderEmailBody(workspaceInviteEmail(SAMPLE_WORKSPACE_INVITE)),
    text: rendered.text,
  };
}

// Where an owner's invitation lands: sign in, choose a password, then the library (#687).
const SAMPLE_OWNER_INVITE_LINK = `${ORIGIN}/auth/confirm?next=%2Fauthor&token_hash=sample-token-hash&type=email`;

function ownerInvitePreview(
  id: EmailPreview["id"],
  name: string,
  destination: Destination,
): EmailPreview {
  const rendered = renderOwnerInviteEmail(destination, SAMPLE_OWNER_INVITE_LINK);
  return {
    id,
    name,
    subject: rendered.subject,
    bodyHtml: renderEmailBody(ownerInviteEmail(destination, SAMPLE_OWNER_INVITE_LINK)),
    text: rendered.text,
  };
}

// The owner's sign-in link and password reset from a person's row (#688).
function ownerAccountLinkPreview(
  id: EmailPreview["id"],
  name: string,
  kind: AccountLinkKind,
  next: string,
): EmailPreview {
  const link = `${ORIGIN}/auth/confirm?next=${encodeURIComponent(next)}&token_hash=sample-token-hash&type=email`;
  const rendered = renderOwnerAccountLinkEmail(kind, link);
  return {
    id,
    name,
    subject: rendered.subject,
    bodyHtml: renderEmailBody(ownerAccountLinkEmail(kind, link)),
    text: rendered.text,
  };
}

// The daily owner digest (#688). A name carries an ampersand, so the escaping shows.
const SAMPLE_DIGEST: DigestContent = {
  signUps: ["Ada Lovelace", "Mary Seacole & Co", "ben.carter@learn.example"],
  bounces: [{ label: "typo@learn.example", kind: "bounced" }],
  accessEnding: [
    { workspace: "Florence's workspace", kind: "exempt", endsAt: "2026-12-14T00:00:00Z" },
  ],
  sends: 38,
};

function ownerDigestPreview(): EmailPreview {
  const link = `${ORIGIN}/owner/people`;
  const rendered = renderOwnerDigestEmail(SAMPLE_DIGEST, link);
  return {
    id: "owner-digest",
    name: "Owner digest",
    subject: rendered.subject,
    bodyHtml: renderEmailBody(ownerDigestEmail(SAMPLE_DIGEST, link)),
    text: rendered.text,
  };
}

// Free access from the People page (#689): given with a last day, a Program, and ended.
function freeAccessPreview(
  id: EmailPreview["id"],
  name: string,
  content: Omit<FreeAccessEmailContent, "link">,
): EmailPreview {
  const full = { ...content, link: `${ORIGIN}/sign-in?next=%2Fauthor%2Fworkspace` };
  const rendered = renderFreeAccessEmail(full);
  return {
    id,
    name,
    subject: rendered.subject,
    bodyHtml: renderEmailBody(freeAccessEmail(full)),
    text: rendered.text,
  };
}

export const EMAIL_PREVIEWS: readonly EmailPreview[] = [
  {
    id: "magic-link",
    name: "Sign-in link",
    subject: renderSignInEmail(SAMPLE_SIGN_IN_LINK, SAMPLE_SIGN_IN_CODE).subject,
    bodyHtml: renderEmailBody(magicLinkEmail(SAMPLE_SIGN_IN_LINK)),
    text: renderSignInEmail(SAMPLE_SIGN_IN_LINK, SAMPLE_SIGN_IN_CODE).text,
  },
  {
    id: "password-reset",
    name: "Password reset",
    subject: renderResetPasswordEmail(SAMPLE_RESET_LINK, SAMPLE_SIGN_IN_CODE).subject,
    bodyHtml: renderEmailBody(resetPasswordEmail(SAMPLE_RESET_LINK, SAMPLE_SIGN_IN_CODE)),
    text: renderResetPasswordEmail(SAMPLE_RESET_LINK, SAMPLE_SIGN_IN_CODE).text,
  },
  {
    id: "class-invite",
    name: "Class invite",
    subject: renderClassInviteEmail(SAMPLE_INVITE_LINK, SAMPLE_SIGN_IN_CODE).subject,
    bodyHtml: renderEmailBody(classInviteEmail(SAMPLE_INVITE_LINK, SAMPLE_SIGN_IN_CODE)),
    text: renderClassInviteEmail(SAMPLE_INVITE_LINK, SAMPLE_SIGN_IN_CODE).text,
  },
  welcomePreview("welcome-student", "Welcome, student", "student", "/learn"),
  welcomePreview("welcome-teacher", "Welcome, teacher", "teacher", "/author"),
  workspaceInvitePreview(),
  ownerInvitePreview(
    "owner-invite-shared",
    "Added by the owner, shared workspace",
    "shared_workspace_teacher",
  ),
  ownerInvitePreview("owner-invite-own", "Added by the owner, own workspace", "own_workspace_free"),
  ownerAccountLinkPreview(
    "owner-sign-in-link",
    "Sign-in link from the owner",
    "sign_in",
    "/author",
  ),
  ownerAccountLinkPreview(
    "owner-password-reset",
    "Password reset from the owner",
    "reset",
    "/account/password?next=%2Fauthor",
  ),
  ownerDigestPreview(),
  freeAccessPreview("free-access-given", "Free access given", {
    event: "granted",
    access: "free_access",
    lastDay: "31 May 2027",
    teacherCap: null,
  }),
  freeAccessPreview("program-given", "Program given", {
    event: "granted",
    access: "program",
    lastDay: "31 August 2027",
    teacherCap: 40,
  }),
  freeAccessPreview("free-access-ended", "Free access ended", {
    event: "revoked",
    access: "free_access",
    lastDay: null,
    teacherCap: null,
  }),
  reminderPreview("reminder-opened", "Assignment is open", "opened"),
  reminderPreview("reminder-closing-soon", "Assignment closes soon", "closing_soon"),
  {
    id: "email-change-current",
    name: "Email change, current address",
    subject: renderEmailChangeCurrentEmail(SAMPLE_EMAIL_CHANGE_LINK, SAMPLE_NEW_ADDRESS).subject,
    bodyHtml: renderEmailBody(
      emailChangeCurrentEmail(SAMPLE_EMAIL_CHANGE_LINK, SAMPLE_NEW_ADDRESS),
    ),
    text: renderEmailChangeCurrentEmail(SAMPLE_EMAIL_CHANGE_LINK, SAMPLE_NEW_ADDRESS).text,
  },
  {
    id: "email-change-new",
    name: "Email change, new address",
    subject: renderEmailChangeNewEmail(SAMPLE_EMAIL_CHANGE_LINK).subject,
    bodyHtml: renderEmailBody(emailChangeNewEmail(SAMPLE_EMAIL_CHANGE_LINK)),
    text: renderEmailChangeNewEmail(SAMPLE_EMAIL_CHANGE_LINK).text,
  },
  {
    id: "email-changed",
    name: "Email changed, old address",
    subject: renderEmailChangedEmail(SAMPLE_NEW_ADDRESS).subject,
    bodyHtml: renderEmailBody(emailChangedEmail(SAMPLE_NEW_ADDRESS)),
    text: renderEmailChangedEmail(SAMPLE_NEW_ADDRESS).text,
  },
];
