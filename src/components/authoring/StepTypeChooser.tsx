"use client";

import { startStepItem } from "@/app/author/case-studies/[caseStudyId]/actions";
import type { CjmmStep } from "@/lib/ngn/types";
import { useItemEditorHost } from "./ItemEditorHost";
import { NewItemChooser } from "./NewItemChooser";

export interface StepTypeChooserProps {
  caseStudyId: string;
  position: CjmmStep;
}

/** Starts a case study step with a new draft item of the chosen type, then shows its editor. */
export function StepTypeChooser({ caseStudyId, position }: StepTypeChooserProps) {
  const { onStepStarted } = useItemEditorHost();
  return (
    <div className="flex flex-col gap-4">
      <NewItemChooser
        create={async (type) => {
          const result = await startStepItem(caseStudyId, position, type);
          if (!result.error) {
            // The button pressed is about to be replaced by the item's editor, which the action's
            // response carries (it revalidates this case study's page): no refresh follows.
            onStepStarted?.();
          }
          return result;
        }}
      />
    </div>
  );
}
