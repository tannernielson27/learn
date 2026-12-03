import type { Metadata } from "next";
import { ReadingWidth } from "@/components/authoring/PageWidth";
import { Notice } from "@/components/ui/Notice";
import { PageHeader, SECTION_HEADING_CLASSES } from "@/components/ui/PageHeader";
import { BillingSection } from "@/components/workspace/BillingSection";
import { InviteColleagueForm } from "@/components/workspace/InviteColleagueForm";
import { MemberList } from "@/components/workspace/MemberList";
import { PendingInvites } from "@/components/workspace/PendingInvites";
import { requireAuthor } from "@/lib/authoring/session";
import type { WorkspaceAccess } from "@/lib/billing/access";
import { currentSubscriptionChoice } from "@/lib/billing/changePlan";
import { trialOnOffer } from "@/lib/billing/checkout";
import { billingReadDeps } from "@/lib/billing/checkoutDeps";
import { inviteLimit } from "@/lib/billing/planChange";
import { PLAN_TEACHER_CAPS, type CheckoutChoice } from "@/lib/billing/plans";
import { readWorkspaceAccessOnce } from "@/lib/billing/requestAccess";
import {
  listMembers,
  listOpenInvites,
  readFounderId,
  readWorkspace,
} from "@/lib/supabase/workspace";
import { isInviteExpired, memberCountLabel, WORKSPACE_PATH } from "@/lib/workspace/workspace";
import { inviteColleague, removeMember, resendInvite, revokeInvite } from "./actions";
import {
  changePlanAction,
  openPortalAction,
  redeemOfferCodeAction,
  startCheckoutAction,
} from "./billingActions";

export const metadata: Metadata = { title: "Workspace" };

/**
 * A teacher's workspace: who teaches in it, and, in a workspace a teacher made by signing up, a
 * form to invite a colleague and the invitations still waiting.
 *
 * `requireAuthor` sends a student to the student home and a visitor to sign in before anything is
 * read. Every read runs as the teacher: `org_members()` and row level security answer only for
 * their own workspace. The shared LeaRN workspace shows its members and no way to invite; joining
 * it stays the owner's step (docs/05 section 7.6), and `create_org_invite` refuses it regardless.
 *
 * The teacher who started a workspace is marked, and is the only one given a Remove on each
 * colleague's row (ADR 0011). That is a courtesy of the page: `remove_org_member` checks the
 * founder itself. The founder is read on its own, so a database that does not have the column yet
 * still draws the page, with nobody marked and no Remove.
 *
 * Billing (#519) is read once from `workspace_access()`, the same read the layout's banner makes
 * (#522, `readWorkspaceAccessOnce`). A database without the billing migration
 * answers nothing there, and the page then has no Billing section. Whether a free trial is still
 * on offer is asked only of the person who started the workspace, with Stripe set up, and only
 * when there is no subscription; the Server Function asks again before any Checkout.
 *
 * The teacher count reads against the workspace's plan's cap (#661: "3 of 5 teachers"), or 10 for
 * a workspace with no plan or a legacy one, and a database without the billing migration.
 *
 * Plans (#662): an Individual workspace, or a Team at its cap (teachers plus pending invitations),
 * shows what to do instead of the invitation form (`inviteLimit`, from `workspace_access()`'s plan
 * and cap). For the person who started the workspace, during a trial or a subscription, the
 * Billing section names the cadence and offers the upgrades; the subscription's price is read from
 * its stored row through the service role (`currentSubscriptionChoice`).
 */
export default async function WorkspacePage({ searchParams }: PageProps<"/author/workspace">) {
  const { supabase, orgId, userId } = await requireAuthor(WORKSPACE_PATH);
  const [workspace, members, invites, founderId, access, query] = await Promise.all([
    readWorkspace(supabase, orgId),
    listMembers(supabase),
    listOpenInvites(supabase),
    readFounderId(supabase, orgId),
    readWorkspaceAccessOnce(supabase),
    searchParams,
  ]);
  const canInvite = workspace?.selfRegistered === true;
  const canRemove = canInvite && founderId === userId;
  const billing = access ? await billingProps(access, { userId, orgId }) : null;
  // The picker starts on the plan the workspace fits: Team once it has more than one teacher,
  // counting invitations still pending. The Server Function counts again before Checkout.
  const now = new Date();
  const pending = (invites ?? []).filter((invite) => !isInviteExpired(invite.expiresAt, now));
  const teachers = (members?.length ?? 0) + pending.length;
  const defaultPlan = teachers > PLAN_TEACHER_CAPS.individual ? "team" : "individual";
  const limit = access ? inviteLimit(access, teachers) : undefined;

  return (
    <ReadingWidth>
      {/* The way back to the library is the layout's navigation (#412). */}
      {/* The label says what the name below is (docs/04 §11). The name is a teacher's own words:
          text, never markup. */}
      <PageHeader
        className="mb-8"
        label="Workspace"
        title={workspace ? workspace.name : "Your workspace"}
      />
      {workspace ? null : (
        <Notice role="alert" live={false} className="mb-8">
          The workspace could not be loaded. Reload the page to try again.
        </Notice>
      )}

      <section aria-labelledby="members-heading" className="mb-10">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4">
          {/* Focusable from script only: removing a colleague sends focus here. */}
          <h2 id="members-heading" tabIndex={-1} className={SECTION_HEADING_CLASSES}>
            Teachers
          </h2>
          {canInvite && members ? (
            <p className="font-mono text-sm text-ink-2">
              {memberCountLabel(members.length, access?.teacherCap)}
            </p>
          ) : null}
        </div>
        {members === null ? (
          <Notice role="alert" live={false}>
            The teachers could not be loaded. Reload the page to try again.
          </Notice>
        ) : (
          <MemberList
            members={members}
            viewerId={userId}
            founderId={canInvite ? founderId : null}
            removeActionFor={
              canRemove ? (memberId) => removeMember.bind(null, memberId) : undefined
            }
            focusAfterRemove="members-heading"
          />
        )}
      </section>

      {canInvite ? (
        <>
          <section aria-labelledby="invite-heading" className="mb-10">
            <h2 id="invite-heading" className={`mb-4 ${SECTION_HEADING_CLASSES}`}>
              Invite a colleague
            </h2>
            <InviteColleagueForm action={inviteColleague} limit={limit} />
          </section>

          <section aria-labelledby="pending-heading">
            {/* Focusable from script only: a confirmed revoke or resend sends focus here. */}
            <h2 id="pending-heading" tabIndex={-1} className={`mb-3 ${SECTION_HEADING_CLASSES}`}>
              Pending invitations
            </h2>
            {invites === null ? (
              <Notice role="alert" live={false}>
                The invitations could not be loaded. Reload the page to try again.
              </Notice>
            ) : (
              <PendingInvites
                invites={invites}
                now={now}
                revokeActionFor={(inviteId) => revokeInvite.bind(null, inviteId)}
                resendActionFor={(inviteId) => resendInvite.bind(null, inviteId)}
                focusAfterChange="pending-heading"
              />
            )}
          </section>
        </>
      ) : workspace ? (
        <section aria-labelledby="invite-heading">
          <h2 id="invite-heading" className={`mb-2 ${SECTION_HEADING_CLASSES}`}>
            Invite a colleague
          </h2>
          <p className="max-w-prose text-ink-2">
            Your LeaRN administrator adds teachers to this workspace.
          </p>
        </section>
      ) : null}

      {access && billing ? (
        <div className="mt-10">
          <BillingSection
            access={access}
            configured={billing.configured}
            trialAvailable={billing.trialAvailable}
            confirmed={query.billing === "started"}
            defaultPlan={defaultPlan}
            checkoutAction={startCheckoutAction}
            portalAction={openPortalAction}
            codeAction={redeemOfferCodeAction}
            current={billing.current}
            planChangeAction={changePlanAction}
          />
        </div>
      ) : null}
    </ReadingWidth>
  );
}

async function billingProps(
  access: WorkspaceAccess,
  caller: { userId: string; orgId: string },
): Promise<{ configured: boolean; trialAvailable: boolean; current: CheckoutChoice | null }> {
  const deps = billingReadDeps();
  const configured = deps.config !== null;
  const manages = configured && access.canManage;
  const asks = manages && access.state.kind === "none";
  const subscribed = manages && (access.state.kind === "trial" || access.state.kind === "active");
  const [trialAvailable, current] = await Promise.all([
    asks ? trialOnOffer(caller, deps) : false,
    subscribed ? currentSubscriptionChoice(caller.orgId, deps) : null,
  ]);
  return { configured, trialAvailable, current };
}
