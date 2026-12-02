import type { ItemType } from "@/lib/ngn/labels";
import { publishBlockers, type PublishMarks } from "@/lib/ngn/quality";
import type { Item } from "@/lib/ngn/schemas";
import { validateItem } from "@/lib/ngn/validate";

export const PUBLISH_CHECK_ERRORS = {
  incomplete: "The question is not complete yet. Fix the problems listed, then publish.",
  noRationale:
    "Write the rationale before publishing. It goes in the Rationale box, below the answers.",
  keyUnconfirmed:
    "Claude wrote this answer key. Check it, then press Confirm answer key before publishing.",
} as const;

export type PublishCheck = { ok: true; item: Item } | { ok: false; error: string };

/**
 * Whether submitted input may be published as an item of the given type: it must validate, be
 * that type, carry a general rationale (spec §6; owner decision 2026-09-19), and, for a variant,
 * have a key the teacher confirmed (#623, ADR 0018 rule 3). `marks` is read by the server from the
 * item's row, never from the request. Every other quality warning stays advice and never blocks.
 * Runs on the server, whatever the editor showed.
 */
export function checkPublishable(
  input: unknown,
  type: ItemType,
  marks: PublishMarks = {},
): PublishCheck {
  const result = validateItem(input);
  if (!result.ok || result.value.type !== type) {
    return { ok: false, error: PUBLISH_CHECK_ERRORS.incomplete };
  }
  const blockers = publishBlockers(result.value, marks);
  if (blockers.some((blocker) => blocker.code === "answer_key_unconfirmed")) {
    return { ok: false, error: PUBLISH_CHECK_ERRORS.keyUnconfirmed };
  }
  if (blockers.length > 0) {
    return { ok: false, error: PUBLISH_CHECK_ERRORS.noRationale };
  }
  return { ok: true, item: result.value };
}
