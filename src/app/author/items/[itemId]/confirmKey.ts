"use server";

import { revalidatePath } from "next/cache";
import type { ConfirmKeyState } from "@/components/authoring/VariantPanel";
import { confirmAnswerKeyOf } from "@/lib/authoring/confirmKey";
import { requireWriter } from "@/lib/authoring/writer";

/**
 * Confirm answer key (#623, ADR 0018 rule 3): the one action on the question page that makes a
 * variant's key the teacher's own. Bound to the question by the page. It writes the mark and
 * nothing else; the teacher still publishes with Publish.
 */
export async function confirmAnswerKey(itemId: string): Promise<ConfirmKeyState> {
  const { supabase } = await requireWriter(`/author/items/${itemId}`);
  const result = await confirmAnswerKeyOf(supabase, itemId);
  if (!result.ok) return { status: "error", error: result.error };

  revalidatePath(`/author/items/${itemId}`);
  revalidatePath("/author/banks/[bankId]", "page");
  return { status: "confirmed" };
}
