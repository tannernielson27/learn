import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { archiveItemAction, restoreItemAction } from "@/app/author/archiveActions";
import { duplicateItemAction } from "@/app/author/duplicateActions";
import { ArchiveButton } from "@/components/authoring/ArchiveButton";
import { DuplicateButton } from "@/components/authoring/DuplicateButton";
import { editorFor, storedItemOf } from "@/components/authoring/editorFor";
import { historyEntries } from "@/components/authoring/historyEntries";
import { ItemEditorWithHistory } from "@/components/authoring/ItemEditorWithHistory";
import { ItemPageHeader } from "@/components/authoring/ItemPageHeader";
import { VariantPanel, type LinkedQuestion } from "@/components/authoring/VariantPanel";
import {
  QuestionResultsPanel,
  QuestionResultsPending,
  RESULTS_PANEL_ID,
} from "@/components/authoring/results/QuestionResultsPanel";
import { textLinkClasses } from "@/components/ui/TextLink";
import { aiDraftEnabled } from "@/lib/ai/config";
import { isUuid } from "@/lib/authoring/ids";
import { readQuestionResults } from "@/lib/authoring/questionResultsData";
import { requireAuthor } from "@/lib/authoring/session";
import { stemExcerpt } from "@/lib/authoring/stemExcerpt";
import { VARIANT_ERRORS, VARIANT_WORDS, isVariantType, isVeryClose } from "@/lib/authoring/variant";
import { HISTORY_LIMIT } from "@/lib/authoring/versionHistory";
import { ITEM_TYPE_LABELS, ITEM_TYPES, type ItemType } from "@/lib/ngn/labels";
import { fromItemRow } from "@/lib/supabase/itemRows";
import { readQuestionAnswers } from "@/lib/supabase/questionStatsReads";
import { Notice } from "@/components/ui/Notice";
import { confirmAnswerKey } from "./confirmKey";
import { suggestRationale } from "./suggestRationale";
import { writeVariant } from "./writeVariant";

export const metadata: Metadata = { title: "Edit question" };

/**
 * Suggest a rationale (#622) and Write a variant (#623) are Server Actions on this page, and wait
 * on Claude: a variant's draft and its one repair fit well inside this.
 */
export const maxDuration = 180;

/** How many of the variants written from a question its page lists. */
const VARIANT_LIMIT = 20;

const linkTo = (row: { id: string; content: unknown }): LinkedQuestion => {
  const stem = (row.content as { stem?: unknown } | null)?.stem;
  return { href: `/author/items/${row.id}`, label: stemExcerpt(stem, 100) || "Untitled question" };
};

export default async function EditItemPage({ params }: PageProps<"/author/items/[itemId]">) {
  const { itemId } = await params;
  if (!isUuid(itemId)) notFound();

  const { supabase } = await requireAuthor(`/author/items/${itemId}`);
  // Authors may read their own org's keys (ADR 0003); RLS limits this row to the author's org.
  const rowRead = supabase
    .from("items")
    .select(
      "id, bank_id, type, cjmm_step, tags, version, status, content, answer_key, rationale, scoring, ai_drafted, answer_key_confirmed, variant_of",
    )
    .eq("id", itemId)
    .maybeSingle();
  // Published snapshots, newest first. They hold answer keys, so they are read only here, for the
  // item's author; RLS limits them to the author's org. One extra row says whether there are more.
  // Read beside the item, which they do not depend on, rather than after it.
  const versionsRead = supabase
    .from("item_versions")
    .select("version, created_at, snapshot, ai_drafted")
    .eq("item_id", itemId)
    .order("version", { ascending: false })
    .limit(HISTORY_LIMIT + 1);
  // #617: the question's answers for its Results panel, called once and beside the row, which
  // they do not depend on. question_answers answers only an author of the question's own
  // workspace, so for anyone else this is no rows, and the page is a 404 below as before.
  // #623: the variants written from this question, named by their stems, beside the row. RLS
  // limits them to the author's workspace, as it does the row.
  const variantsRead = supabase
    .from("items")
    .select("id, content")
    .eq("variant_of", itemId)
    .neq("status", "archived")
    .order("created_at", { ascending: true })
    .limit(VARIANT_LIMIT);
  const answersRead = readQuestionAnswers(supabase, itemId);
  // Handed to the results read below; this only keeps a failure unobserved if the page stops.
  answersRead.catch(() => undefined);
  const [{ data: row }, versionsResult, { data: variantRows }] = await Promise.all([
    rowRead,
    versionsRead,
    variantsRead,
  ]);
  if (!row) notFound();
  // The rest of the quiz's figures need the quiz, so this starts once the row says which. It is
  // not awaited: the editor paints first and the panel streams in under its Suspense boundary.
  const resultsRead = readQuestionResults(supabase, {
    bankId: row.bank_id,
    itemId: row.id,
    answers: answersRead,
  });
  // A variant's source, to link to and to compare stems with (ADR 0018 rule 4). Only a variant
  // waits on this second read; RLS answers no row for a source the author can no longer see.
  const { data: sourceRow } = row.variant_of
    ? await supabase.from("items").select("id, content").eq("id", row.variant_of).maybeSingle()
    : { data: null };

  const opened = editorFor(row.id, row.type, storedItemOf(row));
  // The "Drafted with AI" marks are author-only (ADR 0018 decision 7), read here for the editor.
  const editor = opened ? { ...opened, drafted: row.ai_drafted } : null;

  // A type with no editor yet has nowhere to show them, so they are left unused.
  const { data: versionRows, error: versionsError } = editor
    ? versionsResult
    : { data: [], error: null };
  const versions = versionRows ?? [];

  const label = (ITEM_TYPES as readonly string[]).includes(row.type)
    ? ITEM_TYPE_LABELS[row.type as ItemType]
    : row.type;
  // Only a valid saved item exports (docs/transfer-format.md).
  const exportable = fromItemRow(row).ok;
  const archived = row.status === "archived";
  // Write a variant sits beside Duplicate where drafting is on (#623). A type outside the first
  // slice says so when pressed, before anything is sent; the server refuses it again.
  const variant = aiDraftEnabled() ? (
    <DuplicateButton
      action={writeVariant.bind(null, row.id)}
      label={VARIANT_WORDS.write}
      pendingLabel={VARIANT_WORDS.writing}
      appearance="menu"
      refusal={isVariantType(row.type) ? undefined : VARIANT_ERRORS.unavailable}
    />
  ) : null;
  // Only a key the AI wrote is unconfirmed; every other row reads true (the column's default).
  const unconfirmed = row.answer_key_confirmed === false;
  const isVariant = Boolean(row.variant_of) || unconfirmed;
  const writtenFrom = isVariant ? (sourceRow ? linkTo(sourceRow) : null) : undefined;
  const sourceStem = (sourceRow?.content as { stem?: { value?: unknown } } | null)?.stem?.value;
  const ownStem = (row.content as { stem?: { value?: unknown } } | null)?.stem?.value;
  const veryClose =
    typeof sourceStem === "string" && typeof ownStem === "string"
      ? isVeryClose(ownStem, sourceStem)
      : false;
  const duplicate = (appearance: "button" | "menu" = "button") => (
    <DuplicateButton
      action={duplicateItemAction.bind(null, row.id)}
      label="Duplicate question"
      appearance={appearance}
    />
  );

  return (
    <>
      <ItemPageHeader
        bankHref={`/author/banks/${row.bank_id}`}
        exportHref={exportable ? `/author/items/${row.id}/export` : undefined}
        typeLabel={label}
        status={row.status}
        archivedActions={
          // Archived offers no editor, so its two actions stand here; otherwise they are the
          // editor's More menu, beside Publish.
          archived ? (
            <>
              <ArchiveButton
                action={restoreItemAction.bind(null, row.id)}
                label="Restore question"
              />
              {duplicate()}
            </>
          ) : undefined
        }
      />
      {/* #617: the Results panel beside the editor from 1280px, under it on a narrower screen,
          where this link at the top is the way there. A plain fragment link, so focus moves too. */}
      <p className="mb-4 xl:hidden">
        <a href={`#${RESULTS_PANEL_ID}`} className={textLinkClasses({ size: "sm" })}>
          Go to results
        </a>
      </p>
      <div className="flex flex-col gap-8 xl:grid xl:grid-cols-[minmax(0,1fr)_22rem] xl:items-start">
        <div className="min-w-0">
          {archived ? (
            <Notice className="mb-6 max-w-reading">Archived. Restore it to edit.</Notice>
          ) : null}
          <VariantPanel
            unconfirmed={unconfirmed}
            confirm={isVariant && !archived ? confirmAnswerKey.bind(null, row.id) : undefined}
            writtenFrom={writtenFrom}
            veryClose={veryClose}
            variants={(variantRows ?? []).map(linkTo)}
          />
          {/* The database refuses to change archived content, so an archived item offers no editor. */}
          {archived ? null : editor ? (
            <ItemEditorWithHistory
              editor={editor}
              entries={historyEntries(row, versions.slice(0, HISTORY_LIMIT))}
              truncated={versions.length > HISTORY_LIMIT}
              loadFailed={Boolean(versionsError)}
              published={row.status === "published"}
              suggestRationale={aiDraftEnabled() ? suggestRationale.bind(null, row.id) : undefined}
              keyUnconfirmed={unconfirmed}
              more={
                <>
                  {duplicate("menu")}
                  {variant}
                  <ArchiveButton
                    action={archiveItemAction.bind(null, row.id)}
                    label="Archive question"
                    appearance="menu"
                  />
                </>
              }
            />
          ) : (
            <Notice>This format cannot be edited here yet.</Notice>
          )}
        </div>
        <div className="min-w-0 xl:sticky xl:top-24">
          <Suspense fallback={<QuestionResultsPending />}>
            <QuestionResultsPanel read={resultsRead} />
          </Suspense>
        </div>
      </div>
    </>
  );
}
