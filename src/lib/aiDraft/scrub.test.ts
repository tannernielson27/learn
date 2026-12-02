// #622, ADR 0018 rule 10: a Sentry event from a drafting request carries no question text, key,
// suggestion or note, under any of the names the drafting code uses for them. (A stem under its own
// name is kept on purpose, as `scrub.test.ts` says: it is the teacher's text, not student data.)
import { describe, expect, it } from "vitest";
import { scrubBreadcrumb, scrubEvent } from "@/lib/observability/scrub";
import { FIXTURES } from "@/lib/ngn/fixtures";
import type { Item } from "@/lib/ngn/schemas";
import { rationaleRequest } from "./rationale";

const STEM = "Ms. Harriet Vandermolen, 67, reports crushing chest pain radiating to the jaw.";
const SUGGESTED = "Crushing chest pain to the jaw in a woman of 67 points to a heart attack.";

describe("a drafting request in Sentry", () => {
  it("carries no question, key, suggestion or note", () => {
    const item = {
      ...structuredClone(FIXTURES.multiple_response.canonical),
      stem: { kind: "markdown", value: STEM },
    } as Item;
    const request = rationaleRequest({
      item,
      record: null,
      targets: [{ key: "general", name: "Rationale", about: "" }],
    });
    const answer = { general: SUGGESTED, perElement: [{ id: "a", text: SUGGESTED }], note: STEM };
    const event = {
      message: "the Claude call failed (rejected, HTTP 400)",
      extra: {
        content: request.content,
        system: request.system,
        draft_rationale: answer,
        draftRationale: answer,
        suggestion: { general: SUGGESTED, perElement: { a: SUGGESTED } },
        suggestions: { rationaleGeneral: { text: SUGGESTED } },
        general: SUGGESTED,
        perElement: { a: SUGGESTED },
        note: STEM,
        status: "suggested",
      },
      breadcrumbs: [{ category: "fetch", data: { suggestion: SUGGESTED, note: STEM } }],
    };

    const text = JSON.stringify([scrubEvent(event), ...event.breadcrumbs.map(scrubBreadcrumb)]);
    expect(text).not.toContain("Vandermolen");
    expect(text).not.toContain("heart attack");
    expect(text).toContain("the Claude call failed");
    expect(text).toContain("suggested");
  });
});
