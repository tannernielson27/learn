import { describe, expect, it } from "vitest";
import { ADD_PERSON_MESSAGES, parseAddPersonForm } from "./addPersonForm";

function form(values: Record<string, string>) {
  return { get: (name: string) => (name in values ? values[name] : null) };
}

const SHARED = {
  email: "  Ada@School.EDU ",
  name: "  Ada   Lovelace ",
  destination: "shared_workspace_teacher",
};

describe("parseAddPersonForm", () => {
  it("reads the shared workspace: the address lower-cased, the name cleaned, no reason", () => {
    expect(parseAddPersonForm(form({ ...SHARED, reason: "ignored" }))).toEqual({
      ok: true,
      value: {
        email: "ada@school.edu",
        name: "Ada Lovelace",
        destination: "shared_workspace_teacher",
        reason: null,
      },
    });
  });

  it("reads their own workspace with its reason, spaces collapsed", () => {
    expect(
      parseAddPersonForm(
        form({ ...SHARED, destination: "own_workspace_free", reason: " Pilot\n  school " }),
      ),
    ).toEqual({
      ok: true,
      value: {
        email: "ada@school.edu",
        name: "Ada Lovelace",
        destination: "own_workspace_free",
        reason: "Pilot school",
      },
    });
  });

  it("refuses each field in turn with its own sentence", () => {
    expect(parseAddPersonForm(form({ ...SHARED, email: "two@a.edu, three@b.edu" }))).toEqual({
      ok: false,
      field: "email",
      message: ADD_PERSON_MESSAGES.email,
    });
    expect(parseAddPersonForm(form({ ...SHARED, name: "   " }))).toEqual({
      ok: false,
      field: "name",
      message: ADD_PERSON_MESSAGES.nameEmpty,
    });
    expect(parseAddPersonForm(form({ ...SHARED, name: "x".repeat(81) }))).toEqual({
      ok: false,
      field: "name",
      message: ADD_PERSON_MESSAGES.nameTooLong,
    });
    expect(parseAddPersonForm(form({ ...SHARED, destination: "admin" }))).toEqual({
      ok: false,
      field: "destination",
      message: ADD_PERSON_MESSAGES.destination,
    });
    expect(parseAddPersonForm(form({ email: SHARED.email, name: SHARED.name }))).toMatchObject({
      ok: false,
      field: "destination",
    });
  });

  it("needs a reason for their own workspace, of at most 500 characters", () => {
    const own = { ...SHARED, destination: "own_workspace_free" };
    expect(parseAddPersonForm(form({ ...own, reason: "  " }))).toEqual({
      ok: false,
      field: "reason",
      message: ADD_PERSON_MESSAGES.reasonEmpty,
    });
    expect(parseAddPersonForm(form(own))).toMatchObject({ ok: false, field: "reason" });
    expect(parseAddPersonForm(form({ ...own, reason: "y".repeat(501) }))).toEqual({
      ok: false,
      field: "reason",
      message: ADD_PERSON_MESSAGES.reasonTooLong,
    });
    expect(parseAddPersonForm(form({ ...own, reason: "y".repeat(500) }))).toMatchObject({
      ok: true,
    });
  });
});
