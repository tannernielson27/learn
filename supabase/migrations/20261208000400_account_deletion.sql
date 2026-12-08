-- Delete your account, after a 14-day wait (#708, milestone S19: Account control).
--
-- Owner decisions 2026-12-03: anyone, teacher or student, can delete their own account from
-- /account. Asking starts 14 days in which the account is locked; a confirmation email goes at
-- once, a reminder about 2 days before, and a last one when it is done. Cancelling inside the 14
-- days restores everything, because nothing is changed until the day: asking only writes a row.
-- The shared demo account is refused by the app, which alone knows its address.
--
-- ---------------------------------------------------------------------------
-- The contract
-- ---------------------------------------------------------------------------
--
-- public.account_deletions                                   own row read; no write grant at all
--   One row per account that has ever asked: requested_at, delete_after (14 days on),
--   cancelled_at, the colleague chosen to take over a workspace, and whether the person agreed
--   to close one. Pending = cancelled_at is null. Asking again after a cancel reuses the row.
--
-- public.account_deletion_preview()                                         AUTHENTICATED
--   One row about auth.uid(): role, workspace, whether they founded it, the other teachers in
--   it (id and name, to choose who takes over), how many students its classes hold, whether a
--   student still depends on it, a running subscription, platform owner, and the pending date.
--
-- public.request_account_deletion(p_successor uuid, p_close_workspace boolean)  AUTHENTICATED
--   For auth.uid() only. Answers (outcome, delete_after):
--     requested          the row is written; delete_after is 14 days from now
--     already_requested  it was pending already; delete_after is the date set then
--     platform_owner     an owner of the platform is removed in the SQL editor first
--     has_subscription   they started the workspace (or are its last teacher) and its Stripe
--                        subscription is trialing, active or past_due: cancel it in Billing first
--     needs_successor    they started a workspace other teachers are still in: name one of them
--     needs_close        they are its last teacher and students still depend on it (a class with
--                        a student, an assignment not closed, a live session not ended): agree to
--                        close it, or invite a colleague first
--   On `requested` it signs out the account's other devices (their auth.sessions rows, as
--   remove_org_member does) and writes the audit event `account_deletion_requested`.
--
-- public.cancel_account_deletion()                                          AUTHENTICATED
--   'cancelled' or 'not_pending'. Writes `account_deletion_cancelled`.
--
-- private.delete_account(p_user uuid)                                       OWNER ONLY
--   The deletion itself, when the row is due; answers 'deleted', 'not_due', or a refusal above
--   that has appeared since (the row stays pending and is met again tomorrow). See "The day".
--
-- private.run_account_deletions(p_limit integer)                            OWNER ONLY
--   What pg_cron runs daily (`learn-account-deletion`, 05:17 UTC). Deletes every account past
--   delete_after (each in its own block, so one failure is rolled back alone), queues the
--   reminder for accounts 2 days or less from the day, drops queued mail older than 7 days, and
--   asks the app to send what is queued (private.call_account_deletion_route, as the owner
--   digest is called). Idempotent: a second run the same day finds nothing to do.
--
-- public.due_account_deletion_mail() / public.record_account_deletion_mail(id, log_id)
--                                                                           SERVICE ROLE ONLY
--   The route's side: what is queued (reminders and "it is done" notices, with the address, which
--   for a done notice no longer exists anywhere else), and, once sent, the row is dropped and the
--   done notice's own email log row keeps a hashed address.
--
-- ---------------------------------------------------------------------------
-- The lock
-- ---------------------------------------------------------------------------
--
-- The app sends a pending account to /account/delete from every signed-in page (readViewer,
-- authorForRoute). Here, `private.current_org_id()` and `private.is_author()` answer as for an
-- account with no workspace while a deletion is pending, so no workspace row can be read or
-- written through RLS by a locked teacher, whatever their token. Cheap: one primary-key read,
-- once per statement. Students' own functions are not guarded: what a locked student could
-- still change is their own, and it goes on the day.
--
-- ---------------------------------------------------------------------------
-- The day (private.delete_account)
-- ---------------------------------------------------------------------------
--
-- Under the account's rows locked, with the same rules as removing and moving (ADR 0011) and the
-- abandoned-workspace sweep (ADR 0012):
--
--   A teacher with colleagues left: as if removed. Their live sessions in the workspace end and
--     their pending invitations are revoked (`private.close_departed_teacher`). A founder hands
--     the workspace to the colleague they chose, or if that colleague has gone, to the teacher
--     who has been there longest.
--   The last teacher: the workspace is closed as a move closes it. Sessions end, every pending
--     invitation is revoked, students are taken off its classes (only with the agreement given
--     when asking), and `emptied_at` is set, so the sweep's memberless rule deletes it after 30
--     days once deletion is switched on (ADR 0012), unless the sweep's billing rule keeps it.
--   Every live session they ran, in any workspace, is handed to a teacher of that workspace
--     (the founder first), so the class's answers stay; `sessions_guard_change` is skipped for
--     that one update only. A session in a workspace with no teacher left goes with the account.
--   A student: their class memberships end. Their live session answers stay with the
--     workspace, with the name shown changed to 'Deleted student' and no account behind it
--     (participants.profile_id is set null). Assignment attempts, practice and review entries
--     are tied to the account (student_id not null, on delete cascade) and go with it.
--   Email log rows addressed to them keep a SHA-256 of the address in place of it (ADR 0021
--     keeps addresses 180 days; this account's go now). Audit events keep the account's id,
--     never a name; `account_deletion_completed` is written by the system.
--   Last, the auth.users row: identities, sign-in sessions, the profile, preferences and rate
--     limits go by cascade.
--
-- ---------------------------------------------------------------------------
-- Safe to replay
-- ---------------------------------------------------------------------------
--
-- Tables and indexes only if missing, enum values `if not exists`, policies dropped and made
-- again, functions `create or replace` with grants restated, the trigger `create or replace`,
-- and a scheduling call that updates its one job in place. Every reference to `cron`, `net` and
-- `vault` is dynamic SQL, so the file applies without them. Depends on 20261207000100 (email
-- log), 20261207000200 (platform owners), 20261207000300 (audit events), 20261103000000 (billing
-- rules) and 20261114000000 (the session guard). No merged migration is edited.

-- ---------------------------------------------------------------------------
-- Email kinds (required: no setting ever turns them off)
-- ---------------------------------------------------------------------------

alter type private.email_kind add value if not exists 'account_deletion_requested';
alter type private.email_kind add value if not exists 'account_deletion_reminder';
alter type private.email_kind add value if not exists 'account_deleted';

-- ---------------------------------------------------------------------------
-- The pending state
-- ---------------------------------------------------------------------------

create table if not exists public.account_deletions (
  profile_id uuid primary key references public.profiles (id) on delete cascade,
  requested_at timestamptz not null default now(),
  delete_after timestamptz not null,
  cancelled_at timestamptz,
  -- The colleague a founder chose to take the workspace over. Read on the day, not before.
  successor_id uuid references public.profiles (id) on delete set null,
  -- The last teacher agreed that the workspace closes, students and all.
  close_workspace boolean not null default false,
  -- When the 2-day reminder was queued for this delete_after; cleared by a cancel.
  reminder_queued_at timestamptz,
  constraint account_deletions_after_request check (delete_after > requested_at)
);

-- What the daily job reads: pending rows by their day.
create index if not exists account_deletions_due_idx
  on public.account_deletions (delete_after) where cancelled_at is null;

alter table public.account_deletions enable row level security;
revoke all on public.account_deletions from public, anon, authenticated, service_role;
grant select (profile_id, requested_at, delete_after, cancelled_at)
  on public.account_deletions to authenticated;

drop policy if exists "people read their own deletion" on public.account_deletions;
create policy "people read their own deletion" on public.account_deletions
  for select to authenticated
  using (profile_id = (select auth.uid()));

comment on table public.account_deletions is
  'Delete your account (#708): one row per account that asked. Pending while cancelled_at is '
  'null; deleted by the daily job after delete_after. The owner reads it; changes only through '
  'request_account_deletion and cancel_account_deletion.';

-- Mail the job owes: the reminder, and the notice that it is done (whose address exists nowhere
-- else by then). Dropped once sent, and after 7 days either way.
create table if not exists private.account_deletion_mail (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('reminder', 'deleted')),
  -- No foreign key: a done notice outlives the account.
  profile_id uuid not null,
  email text not null check (length(email) between 3 and 320),
  delete_after timestamptz not null,
  created_at timestamptz not null default now(),
  constraint account_deletion_mail_once unique (profile_id, kind, delete_after)
);

alter table private.account_deletion_mail enable row level security;
revoke all on private.account_deletion_mail from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- The lock
-- ---------------------------------------------------------------------------

create or replace function private.deletion_pending(p_user uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.account_deletions d
     where d.profile_id = p_user and d.cancelled_at is null
  );
$$;

-- Called only from the definer functions below, as their owner: nobody asks about another id.
revoke all on function private.deletion_pending(uuid)
  from public, anon, authenticated, service_role;

-- 20260913000000's two helpers, with the lock: a pending account has no workspace here.
create or replace function private.current_org_id() returns uuid
language sql stable security definer set search_path = ''
as $$
  select p.org_id from public.profiles p
   where p.id = (select auth.uid())
     and not private.deletion_pending(p.id)
$$;

create or replace function private.is_author() returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
     where p.id = (select auth.uid()) and p.role in ('instructor', 'admin')
       and not private.deletion_pending(p.id)
  )
$$;

revoke all on function private.current_org_id() from public, anon;
revoke all on function private.is_author() from public, anon;
grant execute on function private.current_org_id() to authenticated, service_role;
grant execute on function private.is_author() to authenticated, service_role;

-- The session guard stands aside for one update only: the day's hand-over of a deleted
-- teacher's sessions, which sets `learn.host_handover` for its own statement and nobody else can.
create or replace trigger sessions_guard_change
  before insert or update on public.sessions
  for each row
  when (coalesce(current_setting('learn.host_handover', true), '') <> 'on')
  execute function private.guard_session_change();

-- ---------------------------------------------------------------------------
-- What stands in the way
-- ---------------------------------------------------------------------------

-- Teachers of the workspace other than p_user.
create or replace function private.other_teachers(p_user uuid, p_org uuid) returns setof uuid
language sql stable security definer set search_path = ''
as $$
  select p.id from public.profiles p
   where p.org_id = p_org and p.role in ('instructor', 'admin') and p.id <> p_user
   order by p.created_at, p.id;
$$;

revoke all on function private.other_teachers(uuid, uuid)
  from public, anon, authenticated, service_role;

-- Nothing here may still need a teacher: org_move_refusal's 'students_depend', word for word.
create or replace function private.students_depend(p_org uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
           select 1 from public.class_members m
             join public.classes c on c.id = m.class_id
            where c.org_id = p_org
         )
      or exists (
           select 1 from public.assignments a where a.org_id = p_org and a.closes_at > now()
         )
      or exists (
           select 1 from public.sessions s where s.org_id = p_org and s.status <> 'ended'
         );
$$;

revoke all on function private.students_depend(uuid)
  from public, anon, authenticated, service_role;

-- Null, or the word request_account_deletion answers. p_successor and p_close only matter for the
-- two refusals they answer; on the day both come from the row.
create or replace function private.account_deletion_refusal(
  p_user uuid,
  p_successor uuid,
  p_close boolean
)
returns text
language plpgsql stable security definer set search_path = ''
as $$
declare
  user_org uuid;
  user_role public.org_role;
  org_open boolean;
  org_founder uuid;
  colleagues boolean;
begin
  if exists (select 1 from private.platform_owners o where o.profile_id = p_user) then
    return 'platform_owner';
  end if;

  select p.org_id, p.role into user_org, user_role from public.profiles p where p.id = p_user;
  if user_role is null or user_role = 'student' then
    return null;
  end if;

  select o.self_registered, o.founder_id into org_open, org_founder
    from public.orgs o where o.id = user_org;
  colleagues := exists (select 1 from private.other_teachers(p_user, user_org));

  -- A subscription is never left running unnoticed: whoever started the workspace manages its
  -- billing (ADR 0016), and its last teacher is the only one left who could. Any livemode.
  if (org_founder = p_user or not colleagues) and exists (
    select 1 from public.workspace_billing b
     where b.org_id = user_org and b.status in ('trialing', 'active', 'past_due')
  ) then
    return 'has_subscription';
  end if;

  if colleagues then
    if org_founder = p_user and not exists (
      select 1 from private.other_teachers(p_user, user_org) t(id) where t.id = p_successor
    ) then
      return 'needs_successor';
    end if;
    return null;
  end if;

  if coalesce(org_open, false) and private.students_depend(user_org)
     and not coalesce(p_close, false) then
    return 'needs_close';
  end if;
  return null;
end;
$$;

revoke all on function private.account_deletion_refusal(uuid, uuid, boolean)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- What the account page reads
-- ---------------------------------------------------------------------------

create or replace function public.account_deletion_preview()
returns table (
  role text,
  workspace_name text,
  shared_workspace boolean,
  is_founder boolean,
  colleagues jsonb,
  student_count integer,
  students_depend boolean,
  has_subscription boolean,
  platform_owner boolean,
  class_count integer,
  pending_delete_after timestamptz
)
language plpgsql stable security definer set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  user_org uuid;
  user_role public.org_role;
  teacher boolean;
begin
  if caller is null then
    raise exception 'sign in first' using errcode = '42501';
  end if;
  select p.org_id, p.role into user_org, user_role from public.profiles p where p.id = caller;
  teacher := user_role in ('instructor', 'admin');

  return query
  select
    user_role::text,
    case when teacher then o.name end,
    case when teacher then not o.self_registered end,
    case when teacher then o.founder_id is not distinct from caller else false end,
    case when teacher then coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.display_name)
                       order by lower(coalesce(p.display_name, '')), p.id)
        from public.profiles p
       where p.id in (select private.other_teachers(caller, user_org))
    ), '[]'::jsonb) else '[]'::jsonb end,
    case when teacher then (
      select count(distinct m.profile_id)::integer
        from public.class_members m join public.classes c on c.id = m.class_id
       where c.org_id = user_org
    ) else 0 end,
    case when teacher then private.students_depend(user_org) else false end,
    coalesce(private.account_deletion_refusal(caller, null, true) = 'has_subscription', false),
    exists (select 1 from private.platform_owners w where w.profile_id = caller),
    case when user_role = 'student' then (
      select count(*)::integer from public.class_members m where m.profile_id = caller
    ) else 0 end,
    (select d.delete_after from public.account_deletions d
      where d.profile_id = caller and d.cancelled_at is null)
  from (select 1) one
  left join public.orgs o on o.id = user_org;
end;
$$;

revoke all on function public.account_deletion_preview() from public, anon;
grant execute on function public.account_deletion_preview() to authenticated;

-- ---------------------------------------------------------------------------
-- Asking, and cancelling
-- ---------------------------------------------------------------------------

create or replace function public.request_account_deletion(
  p_successor uuid default null,
  p_close_workspace boolean default false
)
returns table (outcome text, delete_after timestamptz)
language plpgsql security definer set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  this_session text := (select auth.jwt()) ->> 'session_id';
  existing public.account_deletions%rowtype;
  refusal text;
  new_after timestamptz := now() + interval '14 days';
  user_org uuid;
begin
  if caller is null then
    raise exception 'sign in first' using errcode = '42501';
  end if;

  select p.org_id into user_org from public.profiles p where p.id = caller for update;
  if not found then
    raise exception 'no account' using errcode = '42501';
  end if;

  select * into existing from public.account_deletions d where d.profile_id = caller;
  if found and existing.cancelled_at is null then
    return query select 'already_requested'::text, existing.delete_after;
    return;
  end if;

  refusal := private.account_deletion_refusal(caller, p_successor, p_close_workspace);
  if refusal is not null then
    return query select refusal, null::timestamptz;
    return;
  end if;

  insert into public.account_deletions as d
    (profile_id, requested_at, delete_after, cancelled_at, successor_id, close_workspace,
     reminder_queued_at)
  values (caller, now(), new_after, null, p_successor, coalesce(p_close_workspace, false), null)
  on conflict (profile_id) do update
    set requested_at = excluded.requested_at,
        delete_after = excluded.delete_after,
        cancelled_at = null,
        successor_id = excluded.successor_id,
        close_workspace = excluded.close_workspace,
        reminder_queued_at = null;

  perform private.write_audit_event(
    caller, private.audit_actor_kind(caller), 'account_deletion_requested', caller, user_org,
    jsonb_strip_nulls(jsonb_build_object(
      'delete_after', new_after, 'successor', p_successor,
      'close_workspace', case when p_close_workspace then true end
    ))
  );

  -- Every other device is signed out: they cannot refresh, and sign in again to a locked
  -- account. This one stays, to show the date and the way back.
  begin
    delete from auth.sessions s
     where s.user_id = caller and s.id::text is distinct from this_session;
  exception when insufficient_privilege or undefined_table then
    null;
  end;

  return query select 'requested'::text, new_after;
end;
$$;

revoke all on function public.request_account_deletion(uuid, boolean) from public, anon;
grant execute on function public.request_account_deletion(uuid, boolean) to authenticated;

create or replace function public.cancel_account_deletion()
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  user_org uuid;
  was_after timestamptz;
begin
  if caller is null then
    raise exception 'sign in first' using errcode = '42501';
  end if;

  update public.account_deletions d
     set cancelled_at = now(), reminder_queued_at = null
   where d.profile_id = caller and d.cancelled_at is null
  returning d.delete_after into was_after;
  if not found then
    return 'not_pending';
  end if;

  delete from private.account_deletion_mail m
   where m.profile_id = caller and m.kind = 'reminder';

  select p.org_id into user_org from public.profiles p where p.id = caller;
  perform private.write_audit_event(
    caller, private.audit_actor_kind(caller), 'account_deletion_cancelled', caller, user_org,
    jsonb_build_object('delete_after', was_after)
  );
  return 'cancelled';
end;
$$;

revoke all on function public.cancel_account_deletion() from public, anon;
grant execute on function public.cancel_account_deletion() to authenticated;

-- ---------------------------------------------------------------------------
-- The day
-- ---------------------------------------------------------------------------

create or replace function private.delete_account(p_user uuid) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  pending public.account_deletions%rowtype;
  user_org uuid;
  user_role public.org_role;
  org_open boolean;
  org_founder uuid;
  heir uuid;
  closed boolean := false;
  refusal text;
  address text;
begin
  select * into pending from public.account_deletions d where d.profile_id = p_user for update;
  if not found or pending.cancelled_at is not null or pending.delete_after > now() then
    return 'not_due';
  end if;

  select p.org_id, p.role into user_org, user_role
    from public.profiles p where p.id = p_user for update;

  if user_role in ('instructor', 'admin') then
    select o.self_registered, o.founder_id into org_open, org_founder
      from public.orgs o where o.id = user_org for no key update;
  end if;

  -- Read again under the locks. The close agreement given when asking still stands; a successor
  -- who has gone is replaced below, so only the hard refusals can stop the day.
  refusal := private.account_deletion_refusal(p_user, pending.successor_id, true);
  if refusal in ('platform_owner', 'has_subscription') then
    return refusal;
  end if;
  if not pending.close_workspace and coalesce(org_open, false)
     and user_role in ('instructor', 'admin')
     and not exists (select 1 from private.other_teachers(p_user, user_org))
     and private.students_depend(user_org) then
    -- Students came to depend on the workspace after the person asked; it is not closed on
    -- them without that agreement. Met again tomorrow; the owner sees it in the run's answer.
    return 'needs_close';
  end if;

  select u.email into address from auth.users u where u.id = p_user;

  if user_role in ('instructor', 'admin') then
    if exists (select 1 from private.other_teachers(p_user, user_org)) then
      if org_founder = p_user then
        select t.id into heir
          from private.other_teachers(p_user, user_org) with ordinality t(id, seniority)
         order by (t.id = pending.successor_id) desc nulls last, t.seniority
         limit 1;
        update public.orgs set founder_id = heir where id = user_org;
      end if;
      perform private.close_departed_teacher(p_user, user_org);
    elsif coalesce(org_open, false) then
      -- The last teacher: closed as a move closes it, then the sweep's memberless rule.
      update public.sessions set status = 'ended' where org_id = user_org and status <> 'ended';
      update public.org_invites
         set revoked_at = now()
       where org_id = user_org and accepted_at is null and revoked_at is null;
      delete from public.class_members m
       using public.classes c
       where c.id = m.class_id and c.org_id = user_org;
      update public.orgs set emptied_at = coalesce(emptied_at, now()) where id = user_org;
      closed := true;
    else
      perform private.close_departed_teacher(p_user, user_org);
    end if;
  end if;

  -- Every session they ran, anywhere, to a teacher of its workspace, so its answers stay.
  perform set_config('learn.host_handover', 'on', true);
  update public.sessions s
     set host_id = (
       select p.id from public.profiles p
         left join public.orgs o on o.id = s.org_id
        where p.org_id = s.org_id and p.role in ('instructor', 'admin') and p.id <> p_user
        order by (p.id = o.founder_id) desc nulls last, p.created_at, p.id
        limit 1
     )
   where s.host_id = p_user
     and exists (
       select 1 from public.profiles p
        where p.org_id = s.org_id and p.role in ('instructor', 'admin') and p.id <> p_user
     );
  perform set_config('learn.host_handover', 'off', true);

  -- A student's live answers stay with the workspace, under no name.
  update public.participants
     set display_name = 'Deleted student', profile_id = null
   where profile_id = p_user;

  -- Their own memberships end here, before the cascade, so the removal record each one leaves
  -- is written while the profile still exists (and then goes with it).
  delete from public.class_members where profile_id = p_user;

  update private.email_log l
     set recipient_email = 'sha256:' || encode(
           sha256(convert_to(lower(btrim(l.recipient_email)), 'UTF8')), 'hex'),
         updated_at = now()
   where l.profile_id = p_user and l.recipient_email is not null
     and l.recipient_email not like 'sha256:%';

  if address is not null and length(address) between 3 and 320 then
    insert into private.account_deletion_mail (kind, profile_id, email, delete_after)
    values ('deleted', p_user, address, pending.delete_after)
    on conflict (profile_id, kind, delete_after) do nothing;
  end if;
  delete from private.account_deletion_mail m where m.profile_id = p_user and m.kind = 'reminder';

  perform private.write_audit_event(
    null, 'system', 'account_deletion_completed', p_user, user_org,
    jsonb_strip_nulls(jsonb_build_object(
      'role', user_role,
      'founder_to', heir,
      'workspace_closed', case when closed then true end,
      'requested_at', pending.requested_at
    ))
  );

  delete from auth.users u where u.id = p_user;
  return 'deleted';
end;
$$;

revoke all on function private.delete_account(uuid)
  from public, anon, authenticated, service_role;

-- What pg_cron calls: the app's route, which sends the queued mail. As call_owner_digest_route.
create or replace function private.call_account_deletion_route() returns text
language plpgsql security definer set search_path = ''
as $$
declare
  target_url text;
  secret text;
begin
  if not exists (select 1 from pg_catalog.pg_extension where extname = 'pg_net') then
    return 'no_pg_net';
  end if;
  if to_regclass('vault.decrypted_secrets') is null then
    return 'no_vault';
  end if;

  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 order by created_at desc limit 1'
    into target_url using 'learn_account_deletion_url';
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 order by created_at desc limit 1'
    into secret using 'learn_cron_secret';

  if target_url is null or target_url !~ '^https://[^\s]+$'
     or secret is null or length(secret) < 32 then
    return 'not_configured';
  end if;

  execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := $4)'
    using target_url,
          '{}'::jsonb,
          jsonb_build_object('Content-Type', 'application/json',
                             'Authorization', 'Bearer ' || secret),
          65000;
  return 'queued';
end;
$$;

revoke all on function private.call_account_deletion_route()
  from public, anon, authenticated, service_role;

create or replace function private.run_account_deletions(p_limit integer default 50)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  due record;
  outcome text;
  outcomes jsonb := '{}'::jsonb;
  reminders integer;
  mail text := 'none_queued';
begin
  for due in
    select d.profile_id from public.account_deletions d
     where d.cancelled_at is null and d.delete_after <= now()
     order by d.delete_after, d.profile_id
     limit least(greatest(coalesce(p_limit, 50), 1), 200)
  loop
    begin
      perform set_config('lock_timeout', '2s', true);
      outcome := private.delete_account(due.profile_id);
    exception when others then
      outcome := 'error_' || sqlstate;
    end;
    outcomes := outcomes || jsonb_build_object(
      outcome, coalesce((outcomes ->> outcome)::integer, 0) + 1);
  end loop;

  with queued as (
    update public.account_deletions d
       set reminder_queued_at = now()
      from auth.users u
     where u.id = d.profile_id
       and d.cancelled_at is null
       and d.reminder_queued_at is null
       and d.delete_after > now()
       and d.delete_after <= now() + interval '2 days'
       and u.email is not null and length(u.email) between 3 and 320
    returning d.profile_id, d.delete_after, u.email
  )
  insert into private.account_deletion_mail (kind, profile_id, email, delete_after)
  select 'reminder', q.profile_id, q.email, q.delete_after from queued q
  on conflict (profile_id, kind, delete_after) do nothing;
  get diagnostics reminders = row_count;

  delete from private.account_deletion_mail m where m.created_at < now() - interval '7 days';

  if exists (select 1 from private.account_deletion_mail) then
    mail := private.call_account_deletion_route();
  end if;

  return jsonb_build_object('outcomes', outcomes, 'reminders', reminders, 'mail', mail);
end;
$$;

revoke all on function private.run_account_deletions(integer)
  from public, anon, authenticated, service_role;

-- 'no_pg_cron', 'scheduled' or 'updated'. Idempotent; call it as postgres. Daily at 05:17 UTC.
create or replace function private.schedule_account_deletion()
returns text
language plpgsql
set search_path = ''
as $$
declare
  job_name constant text := 'learn-account-deletion';
  job_schedule constant text := '17 5 * * *';
  job_command constant text := 'select private.run_account_deletions()';
  existing bigint;
begin
  if not exists (select 1 from pg_catalog.pg_extension where extname = 'pg_cron') then
    return 'no_pg_cron';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(job_name));

  execute 'select jobid from cron.job where jobname = $1 order by jobid limit 1'
    into existing using job_name;

  if existing is null then
    execute 'select cron.schedule($1, $2, $3)' using job_name, job_schedule, job_command;
    return 'scheduled';
  end if;

  execute 'select cron.alter_job(job_id := $1, schedule := $2, command := $3, active := true)'
    using existing, job_schedule, job_command;
  return 'updated';
end;
$$;

revoke all on function private.schedule_account_deletion()
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- The route's side (service role only)
-- ---------------------------------------------------------------------------

create or replace function public.due_account_deletion_mail()
returns table (id uuid, kind text, profile_id uuid, email text, delete_after timestamptz)
language sql stable security definer set search_path = ''
as $$
  select m.id, m.kind, m.profile_id, m.email, m.delete_after
    from private.account_deletion_mail m
   order by m.created_at, m.id
   limit 200;
$$;

revoke all on function public.due_account_deletion_mail() from public, anon, authenticated;
grant execute on function public.due_account_deletion_mail() to service_role;

-- Drops a sent row; true when there was one. For a done notice, the email log row of that send
-- (p_log_id) keeps a hash of the address instead of it.
create or replace function public.record_account_deletion_mail(
  p_id uuid,
  p_log_id uuid default null
)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  sent_kind text;
begin
  delete from private.account_deletion_mail m where m.id = p_id returning m.kind into sent_kind;
  if not found then
    return false;
  end if;
  if sent_kind = 'deleted' and p_log_id is not null then
    update private.email_log l
       set recipient_email = 'sha256:' || encode(
             sha256(convert_to(lower(btrim(l.recipient_email)), 'UTF8')), 'hex'),
           updated_at = now()
     where l.id = p_log_id and l.recipient_email is not null
       and l.recipient_email not like 'sha256:%';
  end if;
  return true;
end;
$$;

revoke all on function public.record_account_deletion_mail(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.record_account_deletion_mail(uuid, uuid) to service_role;

-- Schedules it now where pg_cron is already on; elsewhere this answers 'no_pg_cron'.
select private.schedule_account_deletion();
