"use client";

import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";

/** The name a question row's checkbox posts under; case study rows are left to their own boxes. */
const SELECTABLE = new Set(["item"]);

export interface SelectAllRowsProps {
  /** The selection form the rows' checkboxes join. */
  formId: string;
}

function rowBoxes(formId: string): HTMLInputElement[] {
  const form = document.getElementById(formId);
  if (!(form instanceof HTMLFormElement)) return [];
  return Array.from(form.elements).filter(
    (element): element is HTMLInputElement =>
      element instanceof HTMLInputElement &&
      element.type === "checkbox" &&
      SELECTABLE.has(element.name),
  );
}

type Checked = "none" | "some" | "all";

/** What the rows say, as one string ("some:3"), so an unchanged recount renders nothing new. */
function readChecked(formId: string): string {
  const boxes = rowBoxes(formId);
  const on = boxes.filter((box) => box.checked).length;
  const checked: Checked = on === 0 ? "none" : on === boxes.length ? "all" : "some";
  return `${checked}:${boxes.length}`;
}

/**
 * Select all for the quiz page: checks, or clears, every question row on the page at once. Mixed
 * when only some are checked. Each row it changes sends a change event, so the selection bar
 * counts it as if the teacher had checked it by hand. Needs the script, so it draws nothing before
 * the page hydrates.
 */
export function SelectAllRows({ formId }: SelectAllRowsProps) {
  const ref = useRef<HTMLInputElement>(null);
  const subscribe = useCallback(
    (notify: () => void) => {
      const form = document.getElementById(formId);
      // A reset's event comes before the reset itself, so read once it is done.
      const reset = () => queueMicrotask(notify);
      // A refresh can add or take away rows without a change event.
      const rows = new MutationObserver(notify);
      rows.observe(document.body, { childList: true, subtree: true });
      document.addEventListener("change", notify);
      form?.addEventListener("reset", reset);
      return () => {
        rows.disconnect();
        document.removeEventListener("change", notify);
        form?.removeEventListener("reset", reset);
      };
    },
    [formId],
  );
  const read = useSyncExternalStore(
    subscribe,
    () => readChecked(formId),
    () => null,
  );

  const [checked, rows] = (read ?? "none:0").split(":") as [Checked, string];
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = checked === "some";
  }, [checked]);

  if (read === null || rows === "0") return null;

  function toggle() {
    const on = checked !== "all";
    for (const box of rowBoxes(formId)) {
      if (box.checked === on) continue;
      box.checked = on;
      box.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }

  return (
    <label className="tap-target flex w-fit cursor-pointer items-center gap-3 rounded-md px-3 text-sm font-medium text-ink-1 hover:bg-surface-2">
      <input
        ref={ref}
        type="checkbox"
        checked={checked === "all"}
        onChange={toggle}
        className="size-5 accent-accent"
      />
      Select all questions
    </label>
  );
}
