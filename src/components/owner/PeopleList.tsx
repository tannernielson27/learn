import { PersonActions } from "./PersonActions";
import type { PersonActionState, PersonHistoryState } from "@/lib/owner/personActionState";
import {
  accessLabel,
  dateOrNever,
  lastEmailLabel,
  roleLabel,
  type Person,
} from "@/lib/owner/people";

export interface PeopleListProps {
  people: readonly Person[];
  /** `personAction` (#688). Without it, the rows have no actions. */
  action?: (state: PersonActionState, formData: FormData) => Promise<PersonActionState>;
  /** `personHistoryAction` (#688). */
  historyAction?: (profileId: string) => Promise<PersonHistoryState>;
}

/** Their latest email says the address may be on the do-not-send list. */
const MAY_BE_SUPPRESSED = new Set(["bounced", "complained", "suppressed"]);

/**
 * The People page's list (#687): one row per account, phone first. Each row leads with the name
 * (or the address when there is none), then the facts as short labelled pairs that wrap. Names,
 * addresses and workspace names are other people's words: drawn as text, never as markup. With
 * the two actions, each row ends with its Actions and History (#688).
 */
export function PeopleList({ people, action, historyAction }: PeopleListProps) {
  return (
    <ul aria-label="People" className="flex flex-col divide-y divide-line border-y border-line">
      {people.map((person) => (
        <li key={person.profileId} className="flex min-w-0 flex-col gap-2 px-2 py-3">
          <span className="flex min-w-0 flex-col">
            <span className="break-words text-ink-1">{person.displayName ?? person.email}</span>
            {person.displayName ? (
              <span className="text-sm break-all text-ink-2">{person.email}</span>
            ) : null}
          </span>
          <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm sm:grid-cols-[max-content_minmax(0,1fr)_max-content_minmax(0,1fr)]">
            <Fact term="Role">{roleLabel(person.role)}</Fact>
            <Fact term="Workspace">
              {person.workspace ? (
                <>
                  <span className="break-words">{person.workspace.name}</span>
                  {person.workspace.shared ? <span className="text-ink-2"> (shared)</span> : null}
                </>
              ) : (
                "None"
              )}
            </Fact>
            <Fact term="Access">{accessLabel(person.access)}</Fact>
            <Fact term="Confirmed">{person.emailConfirmed ? "Yes" : "Not yet"}</Fact>
            <Fact term="Signed up">
              <span className="font-mono">{dateOrNever(person.createdAt)}</span>
            </Fact>
            <Fact term="Last sign-in">
              <span className="font-mono">{dateOrNever(person.lastSignInAt)}</span>
            </Fact>
            <Fact term="Last email" wide>
              {lastEmailLabel(person.lastEmail)}
            </Fact>
          </dl>
          {action && historyAction ? (
            <PersonActions
              person={{
                profileId: person.profileId,
                name: person.displayName ?? person.email,
                email: person.email,
                role: person.role,
                inSharedWorkspace: person.workspace?.shared === true,
                mayBeSuppressed: MAY_BE_SUPPRESSED.has(person.lastEmail?.status ?? ""),
              }}
              action={action}
              historyAction={historyAction}
            />
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function Fact({
  term,
  wide = false,
  children,
}: {
  term: string;
  wide?: boolean;
  children: React.ReactNode;
}) {
  return (
    <>
      <dt className="text-ink-2">{term}</dt>
      <dd className={`min-w-0 text-ink-1 ${wide ? "sm:col-span-3" : ""}`.trim()}>{children}</dd>
    </>
  );
}
