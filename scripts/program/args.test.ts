import { describe, expect, it } from "vitest";
import { parseArgs } from "./args.mjs";

describe("parseArgs: trial", () => {
  it("reads an address and a band, the address lower case and the band upper case", () => {
    expect(parseArgs(["trial", " Fay@School.edu ", "--band", "m"])).toEqual({
      command: "trial",
      email: "fay@school.edu",
      band: "M",
      cap: null,
      note: null,
    });
  });

  it("reads XL with a cap and a note, in either flag form", () => {
    expect(
      parseArgs(["trial", "fay@school.edu", "--band=XL", "--cap", "120", "--note=Pilot"]),
    ).toEqual({ command: "trial", email: "fay@school.edu", band: "XL", cap: 120, note: "Pilot" });
  });

  it("refuses a missing or unknown band, XL without a cap, and a cap on S, M or L", () => {
    expect(parseArgs(["trial", "fay@school.edu"])).toEqual({
      error: "Give a band: --band S, M, L or XL.",
    });
    expect(parseArgs(["trial", "fay@school.edu", "--band", "XXL"])).toHaveProperty("error");
    expect(parseArgs(["trial", "fay@school.edu", "--band", "XL"])).toEqual({
      error: "XL needs --cap, a whole number of teachers from 1 to 500.",
    });
    expect(parseArgs(["trial", "fay@school.edu", "--band", "XL", "--cap", "501"])).toHaveProperty(
      "error",
    );
    expect(parseArgs(["trial", "fay@school.edu", "--band", "XL", "--cap", "2.5"])).toHaveProperty(
      "error",
    );
    expect(parseArgs(["trial", "fay@school.edu", "--band", "S", "--cap", "15"])).toEqual({
      error: "--cap is only for XL. S is 15 teachers, M 40 and L 80.",
    });
  });

  it("refuses a missing address, a stray word, an unknown flag and a flag with no value", () => {
    expect(parseArgs(["trial", "--band", "S"])).toHaveProperty("error");
    expect(parseArgs(["trial", "not-an-address", "--band", "S"])).toEqual({
      error: '"not-an-address" is not an email address.',
    });
    expect(parseArgs(["trial", "fay@school.edu", "extra", "--band", "S"])).toHaveProperty("error");
    expect(parseArgs(["trial", "fay@school.edu", "--band", "S", "--colour", "red"])).toEqual({
      error: "trial does not take --colour.",
    });
    expect(parseArgs(["trial", "fay@school.edu", "--band"])).toEqual({
      error: "--band needs a value.",
    });
    expect(parseArgs(["trial", "fay@school.edu", "--band", "S", "--band", "M"])).toEqual({
      error: "--band is given twice.",
    });
    expect(
      parseArgs(["trial", "fay@school.edu", "--band", "S", "--note", "x".repeat(501)]),
    ).toEqual({
      error: "The note is over 500 characters.",
    });
  });
});

describe("parseArgs: contract", () => {
  const base = ["contract", "pat@school.edu", "--band", "L", "--starts", "2027-01-01"];

  it("reads a band, dates, a reference and a note", () => {
    expect(
      parseArgs([...base, "--ends", "2027-08-31", "--ref", " INV-1 ", "--note", "Mercy College"]),
    ).toEqual({
      command: "contract",
      email: "pat@school.edu",
      band: "L",
      cap: null,
      starts: "2027-01-01",
      ends: "2027-08-31",
      ref: "INV-1",
      note: "Mercy College",
      replaceSubscription: false,
    });
  });

  it("reads --replace-subscription, which takes no value", () => {
    expect(
      parseArgs([...base, "--ends", "2027-08-31", "--ref", "INV-1", "--replace-subscription"]),
    ).toMatchObject({ command: "contract", replaceSubscription: true });
  });

  it("needs both dates, real ones, the end after the start, and a reference", () => {
    expect(parseArgs([...base, "--ref", "INV-1"])).toEqual({
      error: "Give the contract's last day: --ends YYYY-MM-DD.",
    });
    expect(parseArgs([...base, "--ends", "2027-02-30", "--ref", "INV-1"])).toEqual({
      error: '"2027-02-30" is not a date. Write it YYYY-MM-DD.',
    });
    expect(parseArgs([...base, "--ends", "2027-01-01", "--ref", "INV-1"])).toEqual({
      error: "The contract must end after it starts.",
    });
    expect(parseArgs([...base, "--ends", "2027-08-31"])).toEqual({
      error: "Give the contract reference: --ref <invoice id or note>.",
    });
    expect(
      parseArgs([
        "contract",
        "pat@school.edu",
        "--band",
        "L",
        "--ends",
        "2027-08-31",
        "--ref",
        "x",
      ]),
    ).toEqual({ error: "Give the contract's first day: --starts YYYY-MM-DD." });
    expect(parseArgs([...base, "--ends", "2027-08-31", "--ref", "x".repeat(201)])).toEqual({
      error: "The contract reference is over 200 characters.",
    });
  });

  it("refuses --replace-subscription on any other command", () => {
    expect(parseArgs(["trial", "fay@school.edu", "--band", "S", "--replace-subscription"])).toEqual(
      {
        error: "trial does not take --replace-subscription.",
      },
    );
  });
});

describe("parseArgs: extend, list, revoke", () => {
  it("reads extend with an end", () => {
    expect(parseArgs(["extend", "Pat@School.edu", "--ends", "2027-12-31"])).toEqual({
      command: "extend",
      email: "pat@school.edu",
      ends: "2027-12-31",
    });
    expect(parseArgs(["extend", "pat@school.edu"])).toHaveProperty("error");
    expect(parseArgs(["extend", "pat@school.edu", "--ends", "31/12/2027"])).toHaveProperty("error");
  });

  it("reads list, and nothing after it", () => {
    expect(parseArgs(["list"])).toEqual({ command: "list" });
    expect(parseArgs(["list", "extra"])).toEqual({ error: "list takes nothing more." });
  });

  it("reads revoke with one address", () => {
    expect(parseArgs(["revoke", "Pat@School.edu"])).toEqual({
      command: "revoke",
      email: "pat@school.edu",
    });
    expect(parseArgs(["revoke"])).toHaveProperty("error");
    expect(parseArgs(["revoke", "pat@school.edu", "--band", "S"])).toHaveProperty("error");
  });

  it("refuses anything else", () => {
    expect(parseArgs([])).toEqual({ error: "Name a command." });
    expect(parseArgs(["delete", "pat@school.edu"])).toEqual({ error: 'Unknown command "delete".' });
  });
});

describe("parseArgs: invoice", () => {
  it("reads a band, discounts, a PO, a term start and --send", () => {
    expect(
      parseArgs([
        "invoice",
        "Pat@School.edu",
        "--band",
        "m",
        "--discount",
        "Founding, multi_year_2",
        "--po",
        "PO-123",
        "--term-start",
        "2027-01-01",
        "--send",
      ]),
    ).toEqual({
      command: "invoice",
      email: "pat@school.edu",
      band: "M",
      amount: null,
      discounts: ["founding", "multi_year_2"],
      po: "PO-123",
      termStart: "2027-01-01",
      send: true,
    });
  });

  it("drafts by default, with no discount, PO or term", () => {
    expect(parseArgs(["invoice", "pat@school.edu", "--band", "S"])).toEqual({
      command: "invoice",
      email: "pat@school.edu",
      band: "S",
      amount: null,
      discounts: [],
      po: null,
      termStart: null,
      send: false,
    });
  });

  it("reads XL with --amount in cents", () => {
    expect(parseArgs(["invoice", "pat@school.edu", "--band=XL", "--amount=950000"])).toMatchObject({
      band: "XL",
      amount: 950000,
    });
  });

  it("refuses what the playbook refuses, with the guard's sentence", () => {
    expect(parseArgs(["invoice", "pat@school.edu", "--band", "XL"])).toEqual({
      error: "XL is quoted: give its yearly price in cents with --amount.",
    });
    expect(parseArgs(["invoice", "pat@school.edu", "--band", "XL", "--amount", "12.50"])).toEqual({
      error: "--amount is a whole number of US cents, such as 950000 for $9,500.",
    });
    expect(parseArgs(["invoice", "pat@school.edu", "--band", "S", "--amount", "100"])).toEqual({
      error: "--amount is only for XL. S, M and L have list prices.",
    });
    expect(
      parseArgs(["invoice", "pat@school.edu", "--band", "M", "--discount", "small_program"]),
    ).toEqual({ error: "small_program is for band S only (6 to 10 teachers)." });
    const guarded = parseArgs([
      "invoice",
      "pat@school.edu",
      "--band",
      "L",
      "--discount",
      "founding,multi_year_3",
    ]);
    expect(guarded).toEqual({ error: expect.stringContaining("Refused by the discount guard") });
    expect(parseArgs(["invoice", "pat@school.edu"])).toEqual({
      error: "Give a band: --band S, M, L or XL.",
    });
    expect(parseArgs(["invoice", "pat@school.edu", "--band", "XXL"])).toEqual({
      error: '"XXL" is not a band: S, M, L or XL.',
    });
    expect(parseArgs(["invoice", "pat@school.edu", "--band", "S", "--discount", ""])).toEqual({
      error: "--discount needs a value.",
    });
  });

  it("refuses a bad term start, a long PO, a value on --send and a cap", () => {
    expect(
      parseArgs(["invoice", "pat@school.edu", "--band", "S", "--term-start", "2027-02-30"]),
    ).toEqual({ error: '"2027-02-30" is not a date. Write it YYYY-MM-DD.' });
    expect(
      parseArgs(["invoice", "pat@school.edu", "--band", "S", "--po", "x".repeat(141)]),
    ).toEqual({ error: "The PO number is over 140 characters." });
    expect(parseArgs(["invoice", "pat@school.edu", "--band", "S", "--send=yes"])).toEqual({
      error: "--send takes no value.",
    });
    expect(parseArgs(["invoice", "pat@school.edu", "--band", "S", "--cap", "3"])).toEqual({
      error: "invoice does not take --cap.",
    });
    expect(parseArgs(["trial", "pat@school.edu", "--band", "S", "--send"])).toEqual({
      error: "trial does not take --send.",
    });
  });
});
