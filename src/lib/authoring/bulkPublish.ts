import { isUuid } from "./ids";
import { countLabel, MOVE_LIMIT } from "./folders";
import { checkPublishable, PUBLISH_CHECK_ERRORS } from "./publishCheck";
import { nextPublishedVersion } from "./versions";
import type { ItemType } from "@/lib/ngn/labels";
import type { CjmmStep } from "@/lib/ngn/types";
import { ITEM_TYPES } from "@/lib/ngn/labels";
import type { Item } from "@/lib/ngn/schemas";

import { fromItemRow, toItemRow, type ItemRow } from "@/lib/supabase/itemRows";

/**
 * Publishing many drafts from the quiz page at once: every draft question in the quiz, or the
 * selected ones. Each draft meets the same check as the editor's Publish (checkPublishable): one
 * that is not complete, has no general rationale, or has a key Claude wrote that nobody confirmed
 * stays a draft, and the page says how many stayed and why. The words and the planning live here;
 * the writes are in bulkPublishData.ts.
 */

/** The field that asks for every draft in the quiz rather than the checked rows. */
export const PUBLISH_ALL = "publishAll";

/** At most this many drafts publish in one press; the rest wait for the next. */
export const PUBLISH_LIMIT = MOVE_LIMIT;

export type PublishDraftsState =
  | { status: "idle" }
  | { status: "done"; message: string; refusals: string[] }
  | { status: "error"; error: string; refusals: string[] };

export type PublishRequest = { ok: true; all: true } | { ok: true; all: false; itemIds: string[] };

export function parsePublishRequest(
  formData: FormData,
): PublishRequest | { ok: false; error: string } {
  if (formData.get(PUBLISH_ALL) !== null) return { ok: true, all: true };
  const raw = formData.getAll("item");
  if (raw.length > PUBLISH_LIMIT) {
    return { ok: false, error: `Publish at most ${PUBLISH_LIMIT} at a time.` };
  }
  if (!raw.every((value): value is string => typeof value === "string" && isUuid(value))) {
    return { ok: false, error: "That selection could not be read. Reload the page and try again." };
  }
  const itemIds = [...new Set(raw)];
  if (itemIds.length === 0) return { ok: false, error: "Select at least one question to publish." };
  return { ok: true, all: false, itemIds };
}

/** A draft as the bulk publish reads it: its row, with what the publish check needs beside it. */
export interface DraftRow extends ItemRow {
  id: string;
  answer_key_confirmed: boolean;
  ai_drafted: string[];
}

/** Why a draft stayed a draft. */
export type StayReason = "incomplete" | "noRationale" | "keyUnconfirmed";

export interface PlannedPublish {
  id: string;
  version: number;
  /** The item as published, which is also its version snapshot. */
  item: Item;
  row: ItemRow;
  aiDrafted: string[];
  /**
   * Whether the stored row already holds what publishing writes (up to the defaults validation
   * fills in), so only its status and version change and drafts can share one write. Otherwise
   * the row is rewritten on its own.
   */
  unchanged: boolean;
}

export interface PublishPlan {
  publish: PlannedPublish[];
  stays: Record<StayReason, number>;
}

function isItemType(type: string): type is ItemType {
  return (ITEM_TYPES as readonly string[]).includes(type);
}

function reasonFor(error: string): StayReason {
  if (error === PUBLISH_CHECK_ERRORS.keyUnconfirmed) return "keyUnconfirmed";
  if (error === PUBLISH_CHECK_ERRORS.noRationale) return "noRationale";
  return "incomplete";
}

/**
 * Decides, for each draft, whether it publishes and at which version. The version is one past the
 * item's latest snapshot, as for a single publish; a case study step keeps the step its position
 * gives it. Pure: the reads are passed in.
 */
export function planPublish(
  drafts: readonly DraftRow[],
  latestVersions: ReadonlyMap<string, number>,
  pinnedSteps: ReadonlyMap<string, CjmmStep>,
): PublishPlan {
  const stays: Record<StayReason, number> = { incomplete: 0, noRationale: 0, keyUnconfirmed: 0 };
  const publish: PlannedPublish[] = [];
  for (const draft of drafts) {
    const stored = fromItemRow(draft);
    if (!stored.ok || !isItemType(draft.type)) {
      stays.incomplete += 1;
      continue;
    }
    const checked = checkPublishable(stored.value, draft.type, {
      answerKeyConfirmed: draft.answer_key_confirmed,
    });
    if (!checked.ok) {
      stays[reasonFor(checked.error)] += 1;
      continue;
    }
    const version = nextPublishedVersion(latestVersions.get(draft.id) ?? null);
    const pinned = pinnedSteps.get(draft.id);
    const item = {
      ...checked.item,
      id: draft.id,
      version,
      ...(pinned ? { cjmmStep: pinned } : {}),
    };
    const row = toItemRow(item);
    publish.push({
      id: draft.id,
      version,
      item,
      row,
      aiDrafted: draft.ai_drafted,
      // Validation only fills in defaults, which every read fills in again, so a stored row needs
      // rewriting only where its id or its step is not what publishing writes.
      unchanged: checked.item.id === draft.id && row.cjmm_step === draft.cjmm_step,
    });
  }
  return { publish, stays };
}

const STAY_WORDS: Record<StayReason, [string, string]> = {
  incomplete: [
    "is not complete yet. Open it to see what is missing.",
    "are not complete yet. Open each to see what is missing.",
  ],
  noRationale: [
    "has no rationale yet. Write one, then publish.",
    "have no rationale yet. Write one for each, then publish.",
  ],
  keyUnconfirmed: [
    "has an answer key Claude wrote. Check it and press Confirm answer key, then publish.",
    "have answer keys Claude wrote. Check each and press Confirm answer key, then publish.",
  ],
};

/** One line per reason that kept drafts back, such as "2 questions have no rationale yet. …". */
export function stayLines(stays: Record<StayReason, number>): string[] {
  return (Object.keys(STAY_WORDS) as StayReason[])
    .filter((reason) => stays[reason] > 0)
    .map((reason) => {
      const count = stays[reason];
      const [one, many] = STAY_WORDS[reason];
      return `${countLabel(count, "question", "questions")} ${count === 1 ? one : many}`;
    });
}

/** "Published 3 questions." */
export function publishSummary(published: number): string {
  return published === 0
    ? "Nothing was published."
    : `Published ${countLabel(published, "question", "questions")}.`;
}

/** "Publish 4 drafts?" */
export function publishConfirmTitle(drafts: number): string {
  return drafts === 1 ? "Publish 1 draft?" : `Publish ${drafts} drafts?`;
}

export const PUBLISH_DRAFTS_ERRORS = {
  none: "There are no drafts to publish here.",
  failed: "The drafts could not be published. Try again.",
  history:
    "Some questions were published, but their version history was not recorded. Open each and publish it again.",
  more: "There are more drafts. Press Publish all drafts again for the rest.",
} as const;
