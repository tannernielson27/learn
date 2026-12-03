import { describe, expect, it } from "vitest";
import { CODE_SHAPE, CROCKFORD, canonicalCode, codeHash, newCode } from "./token.mjs";

describe("newCode", () => {
  it("is SEM and three groups of four Crockford symbols: 12 symbols, 60 random bits", () => {
    const code = newCode();
    expect(code).toMatch(CODE_SHAPE);
    expect(CROCKFORD).toHaveLength(32);
    expect(code.replace(/^SEM-/, "").replaceAll("-", "")).toHaveLength(12);
  });

  it("never holds a letter that reads as another (I, L, O, U)", () => {
    const codes = Array.from({ length: 500 }, () => newCode()).join("");
    expect(codes.slice(4)).not.toMatch(/[ILOU]/);
  });

  it("is new every time", () => {
    expect(new Set(Array.from({ length: 500 }, () => newCode())).size).toBe(500);
  });

  it("uses every symbol of the alphabet", () => {
    const seen = new Set(
      Array.from({ length: 400 }, () => newCode().slice(4).replaceAll("-", "")).join(""),
    );
    expect(seen.size).toBe(32);
  });
});

describe("canonicalCode", () => {
  it("reads a code however it is typed", () => {
    expect(canonicalCode(" sem 7k3m 9qrt 2vwx ")).toBe("SEM-7K3M-9QRT-2VWX");
    expect(canonicalCode("7K3M9QRT2VWX")).toBe("SEM-7K3M-9QRT-2VWX");
    expect(canonicalCode("SEM-AiB2-C3D4-E5F6")).toBe("SEM-A1B2-C3D4-E5F6");
    expect(canonicalCode("SEM-ALB2-C3D4-E5FO")).toBe("SEM-A1B2-C3D4-E5F0");
  });

  it("refuses anything that is not a code", () => {
    for (const value of [undefined, "", "hello", "SEM-UUUU-UUUU-UUUU", "SEM-7K3M-9QRT-2VW"]) {
      expect(canonicalCode(value)).toBeNull();
    }
  });
});

describe("codeHash", () => {
  it("is the digest the database computes (private.offer_code_digest)", () => {
    // The same pair is asserted against the database in supabase/tests/database/offer_codes.test.sql.
    expect(codeHash("SEM-7K3M-9QRT-2VWX")).toBe(
      "537e529c915a05af773115a8bbe305a95a02564ce33ecfb3caa31df41d7509c6",
    );
    expect(codeHash(" sem 7k3m 9qrt 2vwx ")).toBe(codeHash("SEM-7K3M-9QRT-2VWX"));
  });

  it("is 64 lower-case hex digits and never the code", () => {
    const code = newCode();
    expect(codeHash(code)).toMatch(/^[0-9a-f]{64}$/);
    expect(codeHash(code)).not.toContain(code);
  });

  it("is null for anything that is not a code", () => {
    expect(codeHash("hello")).toBeNull();
  });
});
