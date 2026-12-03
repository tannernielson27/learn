import { describe, expect, it } from "vitest";
import { parseArgs } from "./args.mjs";

describe("parseArgs", () => {
  it("reads issue with an offer, and an address and a note when given", () => {
    expect(parseArgs(["issue", "--offer", "team_semester"])).toEqual({
      command: "issue",
      offer: "team_semester",
      email: null,
      note: null,
    });
    expect(
      parseArgs([
        "issue",
        "--offer",
        "individual_semester",
        "--email",
        " Fay@School.edu ",
        "--note",
        " spring, Mercy College ",
      ]),
    ).toEqual({
      command: "issue",
      offer: "individual_semester",
      email: "fay@school.edu",
      note: "spring, Mercy College",
    });
  });

  it("refuses issue without a semester offer", () => {
    expect(parseArgs(["issue"])).toHaveProperty("error");
    expect(parseArgs(["issue", "--offer"])).toHaveProperty("error");
    expect(parseArgs(["issue", "--offer", "team_annual"])).toHaveProperty("error");
  });

  it("refuses a bad address, a long note, an unknown or repeated option, and a stray word", () => {
    expect(parseArgs(["issue", "--offer", "team_semester", "--email", "fay"])).toHaveProperty(
      "error",
    );
    expect(
      parseArgs(["issue", "--offer", "team_semester", "--note", "x".repeat(501)]),
    ).toHaveProperty("error");
    expect(parseArgs(["issue", "--offer", "team_semester", "--price", "1"])).toHaveProperty(
      "error",
    );
    expect(
      parseArgs(["issue", "--offer", "team_semester", "--offer", "team_semester"]),
    ).toHaveProperty("error");
    expect(parseArgs(["issue", "--offer", "team_semester", "extra"])).toHaveProperty("error");
    expect(parseArgs(["issue", "--offer", "team_semester", "--note", "  "])).toHaveProperty(
      "error",
    );
  });

  it("reads list, and nothing after it", () => {
    expect(parseArgs(["list"])).toEqual({ command: "list" });
    expect(parseArgs(["list", "x"])).toHaveProperty("error");
  });

  it("reads revoke by id or by code", () => {
    expect(parseArgs(["revoke", "6f1c1b34-2d0e-4c8a-9d55-0b6c2b0f8e11"])).toEqual({
      command: "revoke",
      id: "6f1c1b34-2d0e-4c8a-9d55-0b6c2b0f8e11",
      code: null,
    });
    expect(parseArgs(["revoke", " sem-7k3m-9qrt-2vwx "])).toEqual({
      command: "revoke",
      id: null,
      code: "SEM-7K3M-9QRT-2VWX",
    });
    expect(parseArgs(["revoke"])).toHaveProperty("error");
    expect(parseArgs(["revoke", "nonsense"])).toHaveProperty("error");
    expect(parseArgs(["revoke", "a", "b"])).toHaveProperty("error");
  });

  it("refuses an unknown command, or none", () => {
    expect(parseArgs([])).toEqual({ error: "Name a command." });
    expect(parseArgs(["grant"])).toEqual({ error: 'Unknown command "grant".' });
  });
});
