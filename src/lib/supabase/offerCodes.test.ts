import { beforeEach, describe, expect, it, vi } from "vitest";
import { checkOfferCode, grantSemesterPass } from "./offerCodes";

const USER = "00000000-0000-4000-8000-0000000000a1";
const CODE_ID = "6f1c1b34-2d0e-4c8a-9d55-0b6c2b0f8e11";
const ORG = "0b9f3c1e-7a52-4d0c-9a51-2f6c1d8e4b10";

type Reply = { data: unknown; error: { code?: string; message?: string } | null };
let reply: Reply;
const rpc = vi.fn<(name: string, args: Record<string, unknown>) => Promise<Reply>>(
  async () => reply,
);
const service = { rpc } as unknown as Parameters<typeof checkOfferCode>[0];
const logged = vi.spyOn(console, "error").mockImplementation(() => {});

beforeEach(() => {
  vi.clearAllMocks();
  reply = { data: null, error: null };
});

describe("checkOfferCode", () => {
  it("asks for the verified account with the code, and answers the offer", async () => {
    reply = { data: [{ code_id: CODE_ID, offer: "team_semester" }], error: null };
    expect(await checkOfferCode(service, USER, "SEM-7K3M-9QRT-2VWX")).toEqual({
      status: "ok",
      codeId: CODE_ID,
      offer: "team_semester",
    });
    expect(rpc).toHaveBeenCalledWith("check_offer_code", {
      p_user: USER,
      p_code: "SEM-7K3M-9QRT-2VWX",
    });
  });

  it("clips an oversized code before it reaches the database", async () => {
    await checkOfferCode(service, USER, "x".repeat(5000));
    expect((rpc.mock.calls[0]?.[1]?.p_code as string).length).toBe(64);
  });

  it("reads the one refusal as refused, and logs nothing for it", async () => {
    reply = { data: null, error: { code: "PT403", message: "this code cannot be used" } };
    expect(await checkOfferCode(service, USER, "SEM-7K3M-9QRT-2VWX")).toEqual({
      status: "refused",
    });
    expect(logged).not.toHaveBeenCalled();
  });

  it("reads any other error, or an odd answer, as unavailable, never logging the code", async () => {
    reply = { data: null, error: { code: "08006", message: "broke on SEM-7K3M-9QRT-2VWX" } };
    expect(await checkOfferCode(service, USER, "SEM-7K3M-9QRT-2VWX")).toEqual({
      status: "unavailable",
    });
    reply = { data: [{ code_id: CODE_ID, offer: "team_annual" }], error: null };
    expect(await checkOfferCode(service, USER, "SEM-7K3M-9QRT-2VWX")).toEqual({
      status: "unavailable",
    });
    expect(JSON.stringify(logged.mock.calls)).not.toContain("7K3M");
  });
});

describe("grantSemesterPass", () => {
  const grant = { orgId: ORG, codeId: CODE_ID, sessionId: "cs_test_1" };

  it("grants once and reports a repeat", async () => {
    reply = { data: "granted", error: null };
    expect(await grantSemesterPass(service, grant)).toBe("granted");
    expect(rpc).toHaveBeenCalledWith("grant_semester", {
      p_org: ORG,
      p_code_id: CODE_ID,
      p_checkout_session_id: "cs_test_1",
    });
    reply = { data: "already_granted", error: null };
    expect(await grantSemesterPass(service, grant)).toBe("already_granted");
  });

  it("throws on an error, naming its code only", async () => {
    reply = { data: null, error: { code: "P0002", message: "no code has that id" } };
    await expect(grantSemesterPass(service, grant)).rejects.toThrow(
      "grant_semester failed (P0002)",
    );
  });
});
