import { describe, expect, it, vi } from "vitest";
import { formatCodes, issueCode, listCodes, revokeCode } from "./commands.mjs";
import { CODE_SHAPE, codeHash } from "./token.mjs";

type Reply = { data: unknown; error: { code?: string; message?: string } | null };
function client(reply: Reply) {
  return {
    rpc: vi.fn<(name: string, args?: Record<string, unknown>) => Promise<Reply>>(async () => reply),
  };
}

describe("issueCode", () => {
  it("sends only the digest, and returns the one copy of the code", async () => {
    const c = client({
      data: [{ status: "issued", code_id: "id-1", expires_at: "2027-01-02T00:00:00Z" }],
      error: null,
    });
    const issued = await issueCode(c, {
      offer: "team_semester",
      email: "fay@school.edu",
      note: "spring",
    });
    expect(issued.status).toBe("issued");
    expect(issued.code).toMatch(CODE_SHAPE);
    expect(issued.expiresAt).toBe("2027-01-02T00:00:00Z");

    const [name, args] = c.rpc.mock.calls[0]!;
    expect(name).toBe("issue_offer_code");
    expect(args).toEqual({
      p_code_hash: codeHash(issued.code!),
      p_offer: "team_semester",
      p_email: "fay@school.edu",
      p_note: "spring",
      p_created_by: "scripts/offer-code.mjs",
    });
    expect(JSON.stringify(args)).not.toContain(issued.code!);
    expect(JSON.stringify(args)).not.toContain(issued.code!.slice(4));
  });

  it("returns no code for a refusal", async () => {
    const c = client({ data: [{ status: "invalid_email" }], error: null });
    expect(await issueCode(c, { offer: "team_semester", email: "x@y.z", note: null })).toEqual({
      status: "invalid_email",
      code: null,
    });
  });

  it("throws on a database error, naming the code", async () => {
    const c = client({ data: null, error: { code: "42501", message: "permission denied" } });
    await expect(issueCode(c, { offer: "team_semester", email: null, note: null })).rejects.toThrow(
      "42501",
    );
  });
});

describe("listCodes", () => {
  it("returns the rows, or none", async () => {
    expect(await listCodes(client({ data: null, error: null }))).toEqual([]);
    const c = client({ data: [{ id: "a" }], error: null });
    expect(await listCodes(c)).toEqual([{ id: "a" }]);
    expect(c.rpc).toHaveBeenCalledWith("list_offer_codes");
  });

  it("throws on a database error", async () => {
    await expect(listCodes(client({ data: null, error: { message: "x" } }))).rejects.toThrow(
      "no code",
    );
  });
});

describe("revokeCode", () => {
  it("revokes by id, or by the digest of a code, never sending the code", async () => {
    const byId = client({ data: [{ revoked: 1 }], error: null });
    expect(await revokeCode(byId, { id: "id-1", code: null })).toBe(1);
    expect(byId.rpc).toHaveBeenCalledWith("revoke_offer_code", { p_id: "id-1", p_code_hash: null });

    const byCode = client({ data: [{ revoked: 0 }], error: null });
    expect(await revokeCode(byCode, { id: null, code: "SEM-7K3M-9QRT-2VWX" })).toBe(0);
    expect(byCode.rpc).toHaveBeenCalledWith("revoke_offer_code", {
      p_id: null,
      p_code_hash: codeHash("SEM-7K3M-9QRT-2VWX"),
    });
  });

  it("answers 0 for no row, and throws on a database error", async () => {
    expect(await revokeCode(client({ data: [], error: null }), { id: "x", code: null })).toBe(0);
    await expect(
      revokeCode(client({ data: null, error: { code: "22P02", message: "bad uuid" } }), {
        id: "x",
        code: null,
      }),
    ).rejects.toThrow("22P02");
  });
});

describe("formatCodes", () => {
  it("prints one line per code, never a digest", () => {
    const text = formatCodes([
      {
        id: "11111111-1111-4111-8111-111111111111",
        offer: "team_semester",
        email: "fay@school.edu",
        note: "spring",
        created_at: "2026-12-03T10:00:00Z",
        used_at: "2026-12-05T10:00:00Z",
        workspace_name: "Mercy",
        state: "used",
        grant_active: true,
      },
      {
        id: "22222222-2222-4222-8222-222222222222",
        offer: "individual_semester",
        email: null,
        note: null,
        created_at: "2026-12-04T10:00:00Z",
        used_at: null,
        workspace_name: null,
        state: "pending",
        grant_active: false,
      },
    ]);
    expect(text.split("\n")).toEqual([
      'used     team_semester       fay@school.edu 2026-12-05 "Mercy" pass on (spring) 11111111-1111-4111-8111-111111111111',
      "pending  individual_semester any address 2026-12-04 22222222-2222-4222-8222-222222222222",
    ]);
  });

  it("says when there are none", () => {
    expect(formatCodes([])).toBe("No codes yet.");
  });
});
