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
import { HISTORY_LIMIT } from "@/lib/authoring/versionHistory";
import { ITEM_TYPE_LABELS, ITEM_TYPES, type ItemType } from "@/lib/ngn/labels";
import { fromItemRow } from "@/lib/supabase/itemRows";
import { readQuestionAnswers } from "@/lib/supabase/questionStatsReads";
import { Notice } from "@/components/ui/Notice";
import { suggestRationale } from "./suggestRationale";

export const metadata: Metadata = { title: "Edit question" };

/** Suggest a rationale (#622) is a Server Action on this page, and waits on Claude. */
export const maxDuration = 180;

export default async function EditItemPage({ params }: PageProps<"/author/items/[itemId]">) {
  const { itemId } = await params;
  if (!isUuid(itemId)) notFound();

  const { supabase } = await requireAuthor(`/author/items/${itemId}`);
  // Authors may read their own org's keys (ADR 0003); RLS limits this row to the author's org.
  const rowRead = supabase
    .from("items")
    .select(
      "id, bank_id, type, cjmm_step, tags, version, status, content, answer_key, rationale, scoring, ai_drafted",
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
  const answersRead = readQuestionAnswers(supabase, itemId);
  // Handed to the results read below; this only keeps a failure unobserved if the page stops.
  answersRead.catch(() => undefined);
  const [{ data: row }, versionsResult] = await Promise.all([rowRead, versionsRead]);
  if (!row) notFound();
  // The rest of the quiz's figures need the quiz, so this starts once the row says which. It is
  // not awaited: the editor paints first and the panel streams in under its Suspense boundary.
  const resultsRead = readQuestionResults(supabase, {
    bankId: row.bank_id,
    itemId: row.id,
    answers: answersRead,
  });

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
          {/* The database refuses to change archived content, so an archived item offers no editor. */}
          {archived ? null : editor ? (
            <ItemEditorWithHistory
              editor={editor}
              entries={historyEntries(row, versions.slice(0, HISTORY_LIMIT))}
              truncated={versions.length > HISTORY_LIMIT}
              loadFailed={Boolean(versionsError)}
              published={row.status === "published"}
              suggestRationale={aiDraftEnabled() ? suggestRationale.bind(null, row.id) : undefined}
              more={
                <>
                  {duplicate("menu")}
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
