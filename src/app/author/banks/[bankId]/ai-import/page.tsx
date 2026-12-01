import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  beginAiImportReading,
  checkAiImportFile,
  discardAiImportBatch,
  finishAiImport,
  registerAiImportFile,
  removeAiImportFile,
  startAiImport,
} from "@/app/author/aiImportActions";
import { AiImportUpload } from "@/components/authoring/AiImportUpload";
import { Breadcrumbs } from "@/components/authoring/FolderBreadcrumbs";
import { PageHeader } from "@/components/ui/PageHeader";
import { ReadingWidth } from "@/components/authoring/PageWidth";
import { aiImportEnabled } from "@/lib/aiImport/config";
import { workspaceEnabled } from "@/lib/aiImport/upload/access";
import { openBatchId, readAllowance, readBatchView } from "@/lib/aiImport/upload/state";
import { isUuid } from "@/lib/authoring/ids";
import { requireAuthor } from "@/lib/authoring/session";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

export const metadata: Metadata = { title: "Import with AI" };

/**
 * Import with AI (#345): upload documents to a quiz and watch them read. Not found while AI
 * import is off for the deployment or the workspace, as the quiz page then shows no link to it.
 */
export default async function AiImportPage({
  params,
  searchParams,
}: PageProps<"/author/banks/[bankId]/ai-import">) {
  const { bankId } = await params;
  if (!isUuid(bankId)) notFound();
  const author = await requireAuthor(`/author/banks/${bankId}/ai-import`);
  if (!aiImportEnabled()) notFound();
  const asked = (await searchParams).batch;
  const askedId = typeof asked === "string" && isUuid(asked) ? asked : null;

  // The workspace's switch, the quiz row and the batch's reads need only the workspace and the
  // address, so they start together. They are still checked in that order, and a later read's
  // answer (or failure) is not looked at until the checks before it pass: a switch that is off
  // is a 404 whatever the batch says.
  const switchRead = workspaceEnabled(author);
  const bankRead = (async () =>
    (await author.supabase.from("item_banks").select("id, name").eq("id", bankId).maybeSingle())
      .data)();
  // Read on the service client, always filtered by the session's workspace: names, statuses
  // and counts only, never a staged question.
  const batchRead = (async () => {
    const service = createSupabaseServiceClient();
    const allowanceRead = readAllowance(service, author.orgId);
    allowanceRead.catch(() => undefined);
    const batchId = askedId ?? (await openBatchId(service, author.orgId, bankId));
    if (batchId === "unavailable") throw new Error("the import could not be read");
    const [view, allowance] = await Promise.all([
      batchId ? readBatchView(service, author.orgId, batchId, bankId) : null,
      allowanceRead,
    ]);
    if (view === "unavailable") throw new Error("the import could not be read");
    return { view, allowance };
  })();
  // Awaited below; this only keeps a failure from going unobserved if the page stops first.
  bankRead.catch(() => undefined);
  batchRead.catch(() => undefined);
  if ((await switchRead) !== true) notFound();

  const bank = await bankRead;
  if (!bank) notFound();

  const { view, allowance } = await batchRead;
  // Another workspace's batch, or another quiz's, reads as no batch at all.
  const initial = view ?? null;

  return (
    <ReadingWidth>
      <Breadcrumbs crumbs={[{ label: bank.name, href: `/author/banks/${bank.id}` }]} />
      <PageHeader title="Import with AI" className="mb-6" />
      <AiImportUpload
        key={initial ? `${initial.id}-${initial.status}` : "new"}
        bankId={bank.id}
        allowance={allowance === "unavailable" ? null : allowance}
        initial={initial}
        actions={{
          start: startAiImport,
          register: registerAiImportFile,
          check: checkAiImportFile,
          remove: removeAiImportFile,
          begin: beginAiImportReading,
          finish: finishAiImport,
          discard: discardAiImportBatch,
        }}
      />
    </ReadingWidth>
  );
}
