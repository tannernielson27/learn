import Link from "next/link";
import { textLinkClasses } from "@/components/ui/TextLink";
import { readWorkspaceAccessOnce } from "@/lib/billing/requestAccess";
import { WORKSPACE_PATH } from "@/lib/workspace/workspace";
import type { AccountSectionProps } from "../accountSection";

/** The workspace page's Billing section, by its heading's id (`BillingSection`). */
export const WORKSPACE_BILLING_PATH = `${WORKSPACE_PATH}#billing-heading`;

/**
 * Workspace, for a teacher: the way to its teachers and invitations, and, for the teacher who
 * started it, to its billing. Billing itself stays on the workspace page. Whether this teacher
 * manages billing is `workspace_access()`'s answer, the one the workspace page reads; with no
 * answer (no billing migration, or a failure) there is no Billing link, as there is no section
 * there. The workspace page checks the role and the founder again on its own.
 */
export async function WorkspaceSection({ viewer }: AccountSectionProps) {
  const access = await readWorkspaceAccessOnce(viewer.supabase);
  const link = textLinkClasses();
  return (
    <ul className="flex flex-col gap-2">
      <li>
        <Link href={WORKSPACE_PATH} className={link}>
          Teachers and invitations
        </Link>
      </li>
      {access?.canManage ? (
        <li>
          <Link href={WORKSPACE_BILLING_PATH} className={link}>
            Billing
          </Link>
        </li>
      ) : null}
    </ul>
  );
}
