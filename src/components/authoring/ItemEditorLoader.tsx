"use client";

import {
  publishBowtie,
  publishDragdropCloze,
  publishDragdropRationale,
  publishDropdownCloze,
  publishDropdownRationale,
  publishDropdownTable,
  publishGrouping,
  publishHighlightTable,
  publishHighlightText,
  publishMatrixMultipleChoice,
  publishMatrixMultipleResponse,
  publishMultipleChoice,
  publishMultipleResponse,
  publishOrderedResponse,
  saveBowtieDraft,
  saveDragdropClozeDraft,
  saveDragdropRationaleDraft,
  saveDropdownClozeDraft,
  saveDropdownRationaleDraft,
  saveDropdownTableDraft,
  saveGroupingDraft,
  saveHighlightTableDraft,
  saveHighlightTextDraft,
  saveMatrixMultipleChoiceDraft,
  saveMatrixMultipleResponseDraft,
  saveMultipleChoiceDraft,
  saveMultipleResponseDraft,
  saveOrderedResponseDraft,
} from "@/app/author/items/[itemId]/actions";
import { useMemo } from "react";
import type { SuggestRationaleResult } from "@/lib/authoring/rationaleSuggestion";
import type { ItemType } from "@/lib/ngn/labels";
import type { SaveResult } from "./EditorShell";
import { ItemEditorHostContext, useItemEditorHost } from "./ItemEditorHost";
import { ItemEditorSwitch, type ItemEditorLoaderProps } from "./ItemEditorSwitch";

export type { ItemEditorLoaderProps };

type Action = (
  itemId: string,
  payload: unknown,
  drafted?: readonly string[],
) => Promise<SaveResult>;

/** Each type's Save draft and Publish, on the item's own row. */
const ACTIONS: Record<ItemType, { save: Action; publish: Action }> = {
  multiple_choice: { save: saveMultipleChoiceDraft, publish: publishMultipleChoice },
  multiple_response: { save: saveMultipleResponseDraft, publish: publishMultipleResponse },
  multiple_response_grouping: { save: saveGroupingDraft, publish: publishGrouping },
  matrix_multiple_choice: {
    save: saveMatrixMultipleChoiceDraft,
    publish: publishMatrixMultipleChoice,
  },
  matrix_multiple_response: {
    save: saveMatrixMultipleResponseDraft,
    publish: publishMatrixMultipleResponse,
  },
  dropdown_table: { save: saveDropdownTableDraft, publish: publishDropdownTable },
  dropdown_cloze: { save: saveDropdownClozeDraft, publish: publishDropdownCloze },
  dropdown_rationale: { save: saveDropdownRationaleDraft, publish: publishDropdownRationale },
  highlight_text: { save: saveHighlightTextDraft, publish: publishHighlightText },
  highlight_table: { save: saveHighlightTableDraft, publish: publishHighlightTable },
  dragdrop_cloze: { save: saveDragdropClozeDraft, publish: publishDragdropCloze },
  dragdrop_rationale: { save: saveDragdropRationaleDraft, publish: publishDragdropRationale },
  ordered_response: { save: saveOrderedResponseDraft, publish: publishOrderedResponse },
  bowtie: { save: saveBowtieDraft, publish: publishBowtie },
};

const NO_MARKS: readonly string[] = [];

/**
 * An item row's editor: its type's form, saving and publishing to that row with its "Drafted with
 * AI" marks. `suggestRationale` is the Server Action bound to this row (#622), handed down by the
 * page only when drafting is on; this file never imports it, so nothing it reaches is bundled.
 */
export function ItemEditorLoader({
  suggestRationale,
  ...props
}: ItemEditorLoaderProps & { suggestRationale?: () => Promise<SuggestRationaleResult> }) {
  const { itemId } = props;
  const { save, publish } = ACTIONS[props.type];
  const outer = useItemEditorHost();
  const drafted = props.drafted ?? NO_MARKS;
  const host = useMemo(
    () => ({ ...outer, ai: { drafted, suggest: suggestRationale } }),
    [outer, drafted, suggestRationale],
  );
  return (
    <ItemEditorHostContext.Provider value={host}>
      <ItemEditorSwitch
        editor={props}
        onSaveDraft={(values, marks) => save(itemId, values, marks)}
        onPublish={(input, marks) => publish(itemId, input, marks)}
      />
    </ItemEditorHostContext.Provider>
  );
}
