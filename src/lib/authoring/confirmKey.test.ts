import { describe, expect, it, vi } from "vitest";
import { CONFIRM_KEY_ERRORS, confirmAnswerKeyOf } from "./confirmKey";
import { RATE_LIMIT_ERRORS } from "./rateLimit";

const ID = "11111111-1111-4111-8111-111111111111";

function client(answer: { data: unknown; error: unknown }) {
  const calls: { update?: unknown; filters: [string, string, unknown][] } = { filters: [] };
  const chain = {
    update: (values: unknown) => {
      calls.update = values;
      return chain;
    },
    eq: (column: string, value: unknown) => {
      calls.filters.push(["eq", column, value]);
      return chain;
    },
    neq: (column: string, value: unknown) => {
      calls.filters.push(["neq", column, value]);
      return chain;
    },
    select: async () => answer,
  };
  const from = vi.fn(() => chain);
  return { client: { from } as never, from, calls };
}

describe("confirmAnswerKeyOf (#623, ADR 0018 rule 3)", () => {
  it("sets the one column, on this question only, unless it is archived", async () => {
    const { client: c, from, calls } = client({ data: [{ id: ID }], error: null });
    await expect(confirmAnswerKeyOf(c, ID)).resolves.toEqual({ ok: true });
    expect(from).toHaveBeenCalledWith("items");
    // Nothing else of the question is written: confirming never saves or publishes it.
    expect(calls.update).toEqual({ answer_key_confirmed: true });
    expect(calls.filters).toEqual([
      ["eq", "id", ID],
      ["neq", "status", "archived"],
    ]);
  });

  it("answers a question it cannot see, or a malformed id, that it no longer exists", async () => {
    const { client: c, from } = client({ data: [], error: null });
    await expect(confirmAnswerKeyOf(c, ID)).resolves.toEqual({
      ok: false,
      error: CONFIRM_KEY_ERRORS.gone,
    });
    await expect(confirmAnswerKeyOf(c, "nope")).resolves.toEqual({
      ok: false,
      error: CONFIRM_KEY_ERRORS.gone,
    });
    expect(from).toHaveBeenCalledTimes(1);
  });

  it("says why a refused write did nothing", async () => {
    const limited = client({ data: null, error: { code: "54000" } });
    await expect(confirmAnswerKeyOf(limited.client, ID)).resolves.toEqual({
      ok: false,
      error: RATE_LIMIT_ERRORS.limited,
    });
    const failed = client({ data: null, error: { code: "42501" } });
    await expect(confirmAnswerKeyOf(failed.client, ID)).resolves.toEqual({
      ok: false,
      error: CONFIRM_KEY_ERRORS.failed,
    });
  });
});
