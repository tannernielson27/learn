"use client";

import { createContext, useContext, useState, type ReactNode, type RefObject } from "react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  SUGGEST_ERRORS,
  isEmptyField,
  rationaleFieldsOf,
  type RationaleField,
  type SuggestRationaleResult,
} from "@/lib/authoring/rationaleSuggestion";

/**
 * Suggest a rationale (#622, ADR 0018), in the editor. The shell asks; each suggestion waits
 * beside its box with Use, Edit and Dismiss, and one Use all fills every box still empty. Nothing
 * enters the form until the teacher chooses, a box with the teacher's words is never replaced, and
 * nothing is saved until Save. A refusal, a note or Dismiss leaves the form as it was.
 *
 * Text the teacher keeps is marked Drafted with AI beside its box while the box has text; the
 * marks go to the server with Save and Publish and are author-only (decision 7). Everything the
 * model wrote is rendered as text, never as HTML.
 */

interface Suggestion {
  path: string;
  name: string;
  text: string;
}

type Asking =
  | { kind: "idle" }
  | { kind: "busy" }
  | { kind: "said"; text: string; tone: "ready" | "note" | "refused" };

export interface RationaleSuggestionsApi {
  /** The suggestion waiting beside a form field, if any. */
  suggestionFor(field: string): Suggestion | undefined;
  /** Whether the text in a field is marked Drafted with AI. */
  isDrafted(field: string): boolean;
  /** Whether a field has the teacher's words in it now. */
  isWritten(field: string): boolean;
  use(field: string): void;
  edit(field: string): void;
  dismiss(field: string): void;
}

const NONE: RationaleSuggestionsApi = {
  suggestionFor: () => undefined,
  isDrafted: () => false,
  isWritten: () => false,
  use: () => {},
  edit: () => {},
  dismiss: () => {},
};

const SuggestionsContext = createContext<RationaleSuggestionsApi>(NONE);

export const RationaleSuggestionsProvider = SuggestionsContext.Provider;

interface Options {
  type: string;
  /** The form as it stands now. */
  values: unknown;
  /** Reads the latest values at the moment a button is pressed. */
  readValues: () => unknown;
  /** Puts text in a form field, marking the form changed. */
  fillField: (field: string, text: string) => void;
  /** The marks the question was saved with (or the restored version had). */
  initialDrafted: readonly string[];
  /** The bound Server Action, when drafting is on and offered here. */
  suggest?: () => Promise<SuggestRationaleResult>;
  form: RefObject<HTMLFormElement | null>;
}

const pathTo = (values: unknown, field: string): unknown =>
  field.split(".").reduce<unknown>((at, key) => {
    if (typeof at !== "object" || at === null) return undefined;
    return (at as Record<string, unknown>)[key];
  }, values);

const textAt = (values: unknown, field: string) => {
  const value = pathTo(values, field);
  return typeof value === "string" ? value : "";
};

/** The suggestions without the one beside `field`. */
const without = (all: Record<string, Suggestion>, field: string) =>
  Object.fromEntries(Object.entries(all).filter(([key]) => key !== field));

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many);

export function useRationaleSuggestions({
  type,
  values,
  readValues,
  fillField,
  initialDrafted,
  suggest,
  form,
}: Options) {
  const [drafted, setDrafted] = useState<string[]>(() => [...initialDrafted]);
  const [suggestions, setSuggestions] = useState<Record<string, Suggestion>>({});
  const [asking, setAsking] = useState<Asking>({ kind: "idle" });

  const fields = rationaleFieldsOf(type, values);
  const byField = new Map(fields.map((field) => [field.field, field]));

  function focusField(field: string) {
    const target = form.current?.querySelector<HTMLElement>(`[name="${field}"]`);
    target?.focus();
  }

  function take(field: string, fill: boolean): boolean {
    const suggestion = suggestions[field];
    if (!suggestion) return false;
    // Filled only into a box that is still empty: the teacher's own words are never replaced.
    if (!isEmptyField(textAt(readValues(), field))) return false;
    if (fill) fillField(field, suggestion.text);
    setDrafted((now) => (now.includes(suggestion.path) ? now : [...now, suggestion.path]));
    setSuggestions((now) => without(now, field));
    return true;
  }

  const api: RationaleSuggestionsApi = {
    suggestionFor: (field) => suggestions[field],
    isDrafted: (field) => {
      const known = byField.get(field);
      return Boolean(known && drafted.includes(known.path) && !isEmptyField(known.text));
    },
    isWritten: (field) => !isEmptyField(textAt(values, field)),
    use(field) {
      if (take(field, true)) focusField(field);
    },
    edit(field) {
      // The suggestion goes in the box, and the teacher goes there to change it.
      if (take(field, true)) focusField(field);
    },
    dismiss(field) {
      setSuggestions((now) => without(now, field));
      focusField(field);
    },
  };

  function useAll() {
    const now = readValues();
    const used = Object.entries(suggestions).filter(([field]) => isEmptyField(textAt(now, field)));
    for (const [field, suggestion] of used) fillField(field, suggestion.text);
    setDrafted((current) => [...new Set([...current, ...used.map(([, s]) => s.path)])]);
    // What is left waits beside a box the teacher has written in, and cannot replace it.
    setSuggestions((current) =>
      Object.fromEntries(
        Object.entries(current).filter(([field]) => !used.some(([taken]) => taken === field)),
      ),
    );
    const count = used.length;
    setAsking({
      kind: "said",
      tone: "ready",
      text: `Used ${count} ${plural(count, "suggestion", "suggestions")}. Save to keep ${plural(count, "it", "them")}.`,
    });
    focusField("rationaleGeneral");
  }

  async function ask() {
    if (!suggest || asking.kind === "busy") return;
    setAsking({ kind: "busy" });
    setSuggestions({});
    let result: SuggestRationaleResult;
    try {
      result = await suggest();
    } catch {
      result = { status: "refused", error: SUGGEST_ERRORS.failed };
    }
    if (result.status === "refused") {
      setAsking({ kind: "said", tone: "refused", text: result.error });
      return;
    }
    if (result.status === "note") {
      setAsking({
        kind: "said",
        tone: "note",
        text: `No rationale was suggested. The AI could not explain the answer key as it is: ${result.note}`,
      });
      return;
    }
    const now = rationaleFieldsOf(type, readValues());
    const found: Record<string, Suggestion> = {};
    for (const field of now) {
      const text = field.key === "general" ? result.general : result.perElement[field.key];
      if (text && isEmptyField(field.text)) {
        found[field.field] = { path: field.path, name: field.name, text };
      }
    }
    const count = Object.keys(found).length;
    setSuggestions(found);
    setAsking({
      kind: "said",
      tone: "ready",
      text:
        count === 0
          ? "Every box has text now, so no suggestion is shown."
          : `${count} ${plural(count, "suggestion is", "suggestions are")} ready, each below its box. Nothing changes until you choose Use.`,
    });
  }

  return {
    api,
    drafted,
    asking,
    ask,
    useAll,
    count: Object.keys(suggestions).length,
    hasEmptyField: fields.some((field: RationaleField) => isEmptyField(field.text)),
  };
}

export const useRationaleSuggestionsApi = () => useContext(SuggestionsContext);

/** The words Drafted with AI, beside a box whose text came from a suggestion. */
export function DraftedMark() {
  return <Badge className="self-start">Drafted with AI</Badge>;
}

/**
 * What stands below a rationale box: its Drafted with AI mark, and a suggestion waiting for the
 * teacher's choice. Each type's editor puts one under each per-option, row, blank or step box.
 */
export function RationaleSuggestionSlot({ field }: { field: string }) {
  const api = useRationaleSuggestionsApi();
  const suggestion = api.suggestionFor(field);
  const drafted = api.isDrafted(field);
  if (!suggestion) return drafted ? <DraftedMark /> : null;
  const blocked = api.isWritten(field);
  return (
    <div
      role="group"
      aria-label={`Suggestion for ${suggestion.name}`}
      data-suggestion={field}
      className="flex flex-col gap-2 rounded-sm border border-line bg-surface-2 p-3"
    >
      <p className="text-xs font-semibold text-ink-2">
        Suggested by AI. Check it before you use it.
      </p>
      {/* Text, never HTML: whatever the model wrote is shown as it is. */}
      <p className="text-sm whitespace-pre-wrap text-ink-1">{suggestion.text}</p>
      {blocked ? (
        <p className="text-sm text-ink-2">
          You have written in this box, so this suggestion cannot replace it.
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          disabled={blocked}
          aria-label={`Use suggestion for ${suggestion.name}`}
          onClick={() => api.use(field)}
        >
          Use
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={blocked}
          aria-label={`Edit suggestion for ${suggestion.name}`}
          onClick={() => api.edit(field)}
        >
          Edit
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-label={`Dismiss suggestion for ${suggestion.name}`}
          onClick={() => api.dismiss(field)}
        >
          Dismiss
        </Button>
      </div>
    </div>
  );
}

/** The Suggest a rationale button, Use all, and the one line that says how it went. */
export function SuggestRationaleControls({
  idPrefix,
  disabledReason,
  asking,
  count,
  onAsk,
  onUseAll,
}: {
  idPrefix: string;
  disabledReason: string | null;
  asking: Asking;
  count: number;
  onAsk: () => void;
  onUseAll: () => void;
}): ReactNode {
  const hintId = `${idPrefix}-suggest-hint`;
  const busy = asking.kind === "busy";
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          busy={busy}
          disabled={disabledReason !== null}
          aria-describedby={disabledReason ? hintId : undefined}
          onClick={onAsk}
        >
          Suggest a rationale
        </Button>
        {count > 0 ? (
          <Button type="button" size="sm" variant="ghost" onClick={onUseAll}>
            Use all
          </Button>
        ) : null}
      </div>
      {disabledReason ? (
        <p id={hintId} className="text-sm text-ink-2">
          {disabledReason}
        </p>
      ) : null}
      <p role="status" className="text-sm text-ink-1">
        {busy ? "Asking the AI for a suggestion…" : asking.kind === "said" ? asking.text : ""}
      </p>
    </div>
  );
}
