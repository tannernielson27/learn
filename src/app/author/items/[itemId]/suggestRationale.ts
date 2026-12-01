"use server";

import { createClaudeClient } from "@/lib/ai/claude";
import { aiDraftEnabled } from "@/lib/ai/config";
import { takeDraftCall } from "@/lib/ai/draftLimit";
import type { UsageRpc } from "@/lib/ai/ledger";
import { draftRationale } from "@/lib/aiDraft/rationale";
import { suggestRationaleFor } from "@/lib/aiDraft/suggest";
import type { SuggestRationaleResult } from "@/lib/authoring/rationaleSuggestion";
import { authorForRoute } from "@/lib/authoring/session";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

/**
 * Suggest a rationale (#622, ADR 0018 rule 6): a Server Action on the author's question page. It
 * is handed to the editor bound to one question by the page (and the case study builder), never
 * imported by a Client Component, so nothing it reaches is in a browser bundle
 * (`noStudentAiDraft.test.ts`). It reads the question again on the server and writes nothing: a
 * suggestion enters the form only when the teacher presses Use, and is saved only by Save.
 *
 * Its answer is plain text for the teacher who asked, and never holds what was sent.
 */
export async function suggestRationale(itemId: string): Promise<SuggestRationaleResult> {
  return suggestRationaleFor(itemId, {
    enabled: aiDraftEnabled(),
    author: authorForRoute,
    draft: ({ userId, ...input }) =>
      draftRationale(
        {
          takeCall: () => takeDraftCall("draft_rationale", userId),
          // supabase-js types `rpc` per call; the ledger types its two calls itself.
          usageRpc: ((name: "settle_ai_usage", args: never) =>
            createSupabaseServiceClient().rpc(name, args)) as unknown as UsageRpc,
          client: () => createClaudeClient(),
        },
        input,
      ),
  });
}
