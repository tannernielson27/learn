"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { DuplicateState } from "@/components/authoring/DuplicateButton";
import { createClaudeClient } from "@/lib/ai/claude";
import { aiDraftEnabled } from "@/lib/ai/config";
import { takeDraftCall } from "@/lib/ai/draftLimit";
import type { UsageRpc } from "@/lib/ai/ledger";
import { draftVariant } from "@/lib/aiDraft/variant";
import { writeVariantFor } from "@/lib/aiDraft/writeVariant";
import { authorForRoute } from "@/lib/authoring/session";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

/**
 * Write a variant (#623, ADR 0018 rules 1 and 6): a Server Action on the author's question page.
 * It is handed to the More menu bound to one question by the page, never imported by a Client
 * Component, so nothing it reaches is in a browser bundle (`noStudentAiDraft.test.ts`). It reads
 * the question again on the server, drafts, and saves the variant as an unconfirmed draft in the
 * same quiz and folder; then it opens the variant, as Duplicate opens a copy.
 *
 * Its answer is one sentence for the teacher who asked, and never holds what was sent or written.
 */
export async function writeVariant(itemId: string): Promise<DuplicateState> {
  const result = await writeVariantFor(itemId, {
    enabled: aiDraftEnabled(),
    author: authorForRoute,
    draft: ({ userId, ...input }) =>
      draftVariant(
        {
          takeCall: () => takeDraftCall("draft_variant", userId),
          // supabase-js types `rpc` per call; the ledger types its two calls itself.
          usageRpc: ((name: "settle_ai_usage", args: never) =>
            createSupabaseServiceClient().rpc(name, args)) as unknown as UsageRpc,
          client: () => createClaudeClient(),
        },
        input,
      ),
  });
  if (result.status !== "created") return { status: "error", error: result.error };

  revalidatePath("/author/banks/[bankId]", "page");
  revalidatePath(`/author/items/${itemId}`);
  redirect(`/author/items/${result.id}`);
}
