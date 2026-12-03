import {
  endsLabel,
  grantActionsFor,
  grantedByLabel,
  kindLabel,
  type FreeAccessState,
  type FreeGrant,
} from "@/lib/owner/freeAccessState";
import { FreeAccessControls } from "./FreeAccessControls";

export interface FreeAccessListProps {
  grants: readonly FreeGrant[];
  /** `freeAccessAction`. Without it, the list has no buttons. */
  action?: (state: FreeAccessState, formData: FormData) => Promise<FreeAccessState>;
}

/**
 * The Free access section of People (#689): every active grant, soonest end first and open-ended
 * last, as `owner_list_free_access` orders them. Each line gives the workspace, what it has and
 * until when, who started it, who gave it and why, and Extend (a Program) and Revoke. Workspace
 * names, addresses and reasons are other people's words: drawn as text.
 */
export function FreeAccessList({ grants, action }: FreeAccessListProps) {
  if (grants.length === 0) {
    return (
      <p role="status" className="text-ink-2">
        No workspace has free access.
      </p>
    );
  }
  return (
    <ul
      aria-label="Free access"
      className="flex flex-col divide-y divide-line border-y border-line"
    >
      {grants.map((grant) => (
        <li key={grant.grantId} className="flex min-w-0 flex-col gap-2 px-2 py-3">
          <span className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3">
            <span className="break-words text-ink-1">{grant.workspaceName}</span>
            <span className="font-mono text-sm text-ink-2">{endsLabel(grant.expiresAt)}</span>
          </span>
          <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
            <dt className="text-ink-2">Access</dt>
            <dd className="min-w-0 text-ink-1">
              {kindLabel(grant.kind)}
              {grant.teacherCap ? `, up to ${grant.teacherCap} teachers` : ""}
            </dd>
            <dt className="text-ink-2">Started by</dt>
            <dd className="min-w-0 break-all text-ink-1">{grant.founderEmail ?? "Nobody"}</dd>
            <dt className="text-ink-2">Given by</dt>
            <dd className="min-w-0 text-ink-1">{grantedByLabel(grant.grantedBy)}</dd>
            {grant.reason ? (
              <>
                <dt className="text-ink-2">Why</dt>
                <dd className="min-w-0 break-words text-ink-1">{grant.reason}</dd>
              </>
            ) : null}
            {grant.contractRef ? (
              <>
                <dt className="text-ink-2">Contract</dt>
                <dd className="min-w-0 break-words text-ink-1">{grant.contractRef}</dd>
              </>
            ) : null}
          </dl>
          {action ? (
            <FreeAccessControls
              actions={grantActionsFor(grant)}
              workspaceName={grant.workspaceName}
              name={grant.founderEmail ?? grant.workspaceName}
              profileId={grant.founderProfileId ?? ""}
              grantId={grant.grantId}
              action={action}
            />
          ) : null}
        </li>
      ))}
    </ul>
  );
}
