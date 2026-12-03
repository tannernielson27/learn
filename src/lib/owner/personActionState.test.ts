import { describe, expect, it } from "vitest";
import {
  PERSON_ACTIONS,
  PERSON_ACTION_WORDS,
  actionsFor,
  isPersonAction,
  type PersonSummary,
} from "./personActionState";

const TEACHER: PersonSummary = {
  profileId: "p1",
  name: "Ada",
  email: "ada@school.edu",
  role: "instructor",
  inSharedWorkspace: true,
  mayBeSuppressed: false,
};

describe("actionsFor", () => {
  it("gives a teacher in the shared workspace every action but Make teacher and Clear", () => {
    expect(actionsFor(TEACHER)).toEqual([
      "resend_invite",
      "sign_in_link",
      "password_reset",
      "make_admin",
      "remove_from_shared",
    ]);
  });

  it("gives an admin Make teacher and no removal (they are made a teacher first)", () => {
    expect(actionsFor({ ...TEACHER, role: "admin" })).toEqual([
      "resend_invite",
      "sign_in_link",
      "password_reset",
      "make_teacher",
    ]);
  });

  it("gives a teacher in a workspace of their own no removal", () => {
    expect(actionsFor({ ...TEACHER, inSharedWorkspace: false })).not.toContain(
      "remove_from_shared",
    );
  });

  it("gives a student or an account with no role only the emails, and Clear when it bounced", () => {
    expect(actionsFor({ ...TEACHER, role: "student" })).toEqual(["sign_in_link", "password_reset"]);
    expect(actionsFor({ ...TEACHER, role: null, mayBeSuppressed: true })).toEqual([
      "sign_in_link",
      "password_reset",
      "clear_do_not_send",
    ]);
  });
});

describe("the words", () => {
  it("has a button, a question, a description and a confirm for every action, with no emoji", () => {
    for (const action of PERSON_ACTIONS) {
      const words = PERSON_ACTION_WORDS[action];
      const all = [words.button, words.title(TEACHER), words.description(TEACHER), words.confirm];
      expect(words.title(TEACHER)).toMatch(/\?$/);
      expect(words.confirm).not.toMatch(/^ok$/i);
      expect(all.join(" ")).not.toMatch(/\p{Extended_Pictographic}/u);
    }
  });

  it("knows its own actions", () => {
    expect(isPersonAction("make_admin")).toBe(true);
    expect(isPersonAction("drop_tables")).toBe(false);
    expect(isPersonAction(null)).toBe(false);
  });
});
