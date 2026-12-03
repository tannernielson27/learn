-- The audit log, the owner's per-person actions and the daily owner digest (#688, S18, ADR 0021
-- §1, §4 and §6).
--
-- ---------------------------------------------------------------------------
-- The audit log
-- ---------------------------------------------------------------------------
--
-- `private.audit_events` is append-only: one row per change to a person's place or role, written
-- in the same transaction as the change. A row holds who did it (`actor_profile_id`, null for the
-- SQL editor, a script or a job, with `actor_kind` 'system'), what (`action`, lower-case snake),
-- to whom (`subject_profile_id`, `subject_org_id`), and a small `detail` object of what changed.
-- Never an address, a token or a message: the functions below write ids, roles and words only.
--
-- RLS is on with no policy and no API role has any grant, the service role included. A trigger
-- refuses UPDATE, DELETE and TRUNCATE for everyone, the table's owner included, so a row once
-- written stays. Rows are kept indefinitely (no retention job, owner decision 2026-12-02).
--
-- Who writes rows:
--
--   the owner's functions below    owner_set_role, owner_remove_from_shared_workspace,
--                                  owner_clear_suppression, and owner_add_person (replaced here
--                                  so that it records an add). Each writes one row as the owner's
--                                  and tells the profile trigger not to write a second.
--   record_audit_event             the app, for an owner action that changes nothing in the
--                                  database: a sign-in link, a password reset or an invitation
--                                  sent again. An 'owner' row is refused unless its actor is one.
--   profiles_audit (a trigger)     every later change of a profile's workspace or role, however
--                                  it was made: remove_org_member ('workspace_member_removed',
--                                  by the founder), accept_org_invite moving a teacher
--                                  ('workspace_moved'), the SQL editor ('role_changed', by the
--                                  system). A first role (signing up, joining a class, being
--                                  added) is not a change and writes nothing.
--   org_invites_audit (a trigger)  an accepted workspace invitation
--                                  ('workspace_invite_accepted', by whoever accepted it).
--
-- ---------------------------------------------------------------------------
-- What the server calls (service_role only)
-- ---------------------------------------------------------------------------
--
--   record_audit_event(actor, kind, action, subject, org, detail)   one row; answers its id
--   owner_person_history(owner, profile)        their email log and audit rows, newest first
--   owner_set_role(owner, profile, role)        instructor <-> admin
--   owner_remove_from_shared_workspace(owner, profile)
--                                               ADR 0011's Remove, from the shared workspace
--   owner_clear_suppression(owner, email)       takes an address off the do-not-send list
--   owner_digest_rows(since)                    what the daily digest says
--   owner_digest_recipients()                   who it goes to: every platform owner
--
-- Each owner_* function checks `p_owner` against private.platform_owners again. The ones that
-- change something answer 'not_owner' and change nothing; the history raises 42501, as
-- owner_list_people does. They answer one word, which the app turns into a sentence:
--
--   owner_set_role      changed | unchanged | not_owner | invalid (a role other than instructor
--                       or admin) | not_found (no account, or one with no workspace role) |
--                       student (never promoted or demoted) | last_admin (the workspace's only
--                       admin is not demoted)
--   owner_remove_...    removed | not_owner | not_found | student | not_shared (they teach in a
--                       workspace of their own) | is_admin (as remove_org_member answers: an
--                       admin is made a teacher first)
--   owner_clear_...     cleared | not_suppressed | not_owner | invalid
--
-- Removing from the shared workspace is remove_org_member's path (ADR 0011, migration
-- 20261011000000): a new, empty self-registered workspace named after them and founded by them
-- (`private.found_workspace`), their live sessions there ended and the invitations they sent
-- revoked (`private.close_departed_teacher`), any invitation into it waiting at their own address
-- revoked, and every Auth session of theirs deleted, which is what Supabase Auth's global sign-out
-- does: their refresh tokens stop working at once, and the access token they hold ends within the
-- hour while the profile row already says where they are.
--
-- ---------------------------------------------------------------------------
-- The daily digest (ADR 0021 §6)
-- ---------------------------------------------------------------------------
--
-- pg_cron runs `private.call_owner_digest_route()` at 14:00 UTC, which POSTs to
-- `learn_owner_digest_url` (the deployment's full URL of /api/cron/owner-digest) with the same
-- `learn_cron_secret` the reminder route uses, both read from Vault. The route asks
-- owner_digest_rows what happened in the last day and emails each owner, or nobody when there is
-- nothing to say. `private.schedule_owner_digest()` schedules the job `learn-owner-digest`; it is
-- called below, answers 'no_pg_cron' where pg_cron is not on, and is idempotent. Until the Vault
-- URL is stored the job answers 'not_configured' and sends nothing (docs/05 §7.8). Every
-- reference to `cron`, `net` and `vault` is dynamic SQL, so the file applies without them.
--
-- Safe to replay on a fresh project: the table and its indexes are created only if missing, the
-- functions are replaced, the triggers are created or replaced, and the grants and revokes
-- restated. No data is written; the schedule call changes nothing the second time.

-- ---------------------------------------------------------------------------
-- The table
-- ---------------------------------------------------------------------------

create table if not exists private.audit_events (
  id bigint generated always as identity primary key,
  -- Who did it. No foreign key: the log outlives the account.
  actor_profile_id uuid,
  actor_kind text not null check (actor_kind in ('owner', 'teacher', 'student', 'system')),
  action text not null check (action ~ '^[a-z][a-z0-9_]{0,63}$'),
  -- To whom, and in which workspace. No foreign keys, for the same reason.
  subject_profile_id uuid,
  subject_org_id uuid,
  -- Ids, roles and words only: never an address, a token or a message.
  detail jsonb not null default '{}'::jsonb
    check (jsonb_typeof(detail) = 'object' and length(detail::text) <= 2000),
  created_at timestamptz not null default now()
);

create index if not exists audit_events_subject_profile_idx
  on private.audit_events (subject_profile_id, created_at desc);
create index if not exists audit_events_created_idx
  on private.audit_events (created_at);

revoke all on private.audit_events from public, anon, authenticated, service_role;
alter table private.audit_events enable row level security;

comment on table private.audit_events is
  'Append-only audit log (ADR 0021 §4): who changed a person''s place or role, and the owner''s '
  'actions. RLS on, no policy, no grant to any API role; a trigger refuses update, delete and '
  'truncate. Read through public.owner_person_history.';

-- Refuses every change to a written row, whoever asks.
create or replace function private.refuse_audit_change() returns trigger
language plpgsql set search_path = ''
as $$
begin
  raise exception 'the audit log is append-only' using errcode = '42501';
end;
$$;

revoke all on function private.refuse_audit_change()
  from public, anon, authenticated, service_role;

create or replace trigger audit_events_append_only
  before update or delete on private.audit_events
  for each row execute function private.refuse_audit_change();

create or replace trigger audit_events_no_truncate
  before truncate on private.audit_events
  for each statement execute function private.refuse_audit_change();

-- ---------------------------------------------------------------------------
-- Writing a row
-- ---------------------------------------------------------------------------

-- One row; answers its id. Raises 22023 on an actor kind outside the four, an action that is not
-- lower-case snake, or a detail that is not a small object. Checks nothing about who the actor
-- is: callers do (record_audit_event, the owner functions, the triggers).
create or replace function private.write_audit_event(
  p_actor uuid,
  p_actor_kind text,
  p_action text,
  p_subject_profile uuid,
  p_subject_org uuid,
  p_detail jsonb
)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  new_id bigint;
  detail jsonb := coalesce(p_detail, '{}'::jsonb);
begin
  if coalesce(p_actor_kind, '') not in ('owner', 'teacher', 'student', 'system') then
    raise exception 'unknown actor kind' using errcode = '22023';
  end if;
  if coalesce(p_action, '') !~ '^[a-z][a-z0-9_]{0,63}$' then
    raise exception 'an action is lower-case snake, up to 64 characters' using errcode = '22023';
  end if;
  if jsonb_typeof(detail) <> 'object' or length(detail::text) > 2000 then
    raise exception 'a detail is a small object' using errcode = '22023';
  end if;

  insert into private.audit_events as e
    (actor_profile_id, actor_kind, action, subject_profile_id, subject_org_id, detail)
  values (p_actor, p_actor_kind, p_action, p_subject_profile, p_subject_org, detail)
  returning e.id into new_id;
  return new_id;
end;
$$;

revoke all on function private.write_audit_event(uuid, text, text, uuid, uuid, jsonb)
  from public, anon, authenticated, service_role;

-- What the app calls, for an owner action the database does not see: a sign-in link, a password
-- reset or an invitation sent again. An 'owner' row needs an owner as its actor (42501
-- otherwise); the rest as write_audit_event.
create or replace function public.record_audit_event(
  p_actor uuid,
  p_actor_kind text,
  p_action text,
  p_subject_profile uuid default null,
  p_subject_org uuid default null,
  p_detail jsonb default '{}'::jsonb
)
returns bigint
language plpgsql security definer set search_path = ''
as $$
begin
  if p_actor_kind = 'owner' and not private.is_platform_owner(p_actor) then
    raise exception 'not a platform owner' using errcode = '42501';
  end if;
  return private.write_audit_event(
    p_actor, p_actor_kind, p_action, p_subject_profile, p_subject_org, p_detail
  );
end;
$$;

revoke all on function public.record_audit_event(uuid, text, text, uuid, uuid, jsonb)
  from public, anon, authenticated;
grant execute on function public.record_audit_event(uuid, text, text, uuid, uuid, jsonb)
  to service_role;

-- ---------------------------------------------------------------------------
-- The paths that already existed
-- ---------------------------------------------------------------------------

-- Who a signed-in actor is, for a trigger's row: a student or a teacher. Null (no signed-in
-- caller: the service role, the SQL editor, a job) is the system.
create or replace function private.audit_actor_kind(p_actor uuid) returns text
language sql stable security definer set search_path = ''
as $$
  select case
           when p_actor is null then 'system'
           when (select p.role from public.profiles p where p.id = p_actor) = 'student'
             then 'student'
           else 'teacher'
         end;
$$;

revoke all on function private.audit_actor_kind(uuid)
  from public, anon, authenticated, service_role;

-- A profile's workspace or role changed after it had one. The owner functions write their own,
-- richer row and set `learn.audit_handled` for the length of their update, so this writes none.
create or replace function private.audit_profile_change() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
begin
  if coalesce(current_setting('learn.audit_handled', true), '') = 'on' then
    return null;
  end if;
  -- A first role (signing up, joining a class, being added) is not a change.
  if old.role is null then
    return null;
  end if;
  if old.org_id is not distinct from new.org_id and old.role is not distinct from new.role then
    return null;
  end if;

  perform private.write_audit_event(
    actor,
    private.audit_actor_kind(actor),
    case
      when old.org_id is not distinct from new.org_id then 'role_changed'
      -- Someone signed in moved another account: remove_org_member is the only such path.
      when actor is not null and actor <> new.id then 'workspace_member_removed'
      else 'workspace_moved'
    end,
    new.id,
    coalesce(new.org_id, old.org_id),
    jsonb_strip_nulls(jsonb_build_object(
      'from_org', old.org_id, 'to_org', new.org_id,
      'from_role', old.role, 'to_role', new.role
    ))
  );
  return null;
end;
$$;

revoke all on function private.audit_profile_change()
  from public, anon, authenticated, service_role;

create or replace trigger profiles_audit
  after update of org_id, role on public.profiles
  for each row execute function private.audit_profile_change();

-- A workspace invitation accepted, by whoever accepted it.
create or replace function private.audit_invite_accepted() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.write_audit_event(
    new.accepted_by,
    case when new.accepted_by is null then 'system' else 'teacher' end,
    'workspace_invite_accepted',
    new.accepted_by,
    new.org_id,
    jsonb_strip_nulls(jsonb_build_object('invite_id', new.id, 'invited_by', new.invited_by))
  );
  return null;
end;
$$;

revoke all on function private.audit_invite_accepted()
  from public, anon, authenticated, service_role;

create or replace trigger org_invites_audit
  after update of accepted_at on public.org_invites
  for each row
  when (old.accepted_at is null and new.accepted_at is not null)
  execute function private.audit_invite_accepted();

-- ---------------------------------------------------------------------------
-- Add a person, now recorded (20261206000200's function, plus one audit row per add)
-- ---------------------------------------------------------------------------

create or replace function public.owner_add_person(
  p_owner uuid,
  p_email text,
  p_name text,
  p_destination text,
  p_reason text default null
)
returns table (outcome text, profile_id uuid, org_id uuid)
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  address text := lower(btrim(coalesce(p_email, '')));
  typed_name text := nullif(regexp_replace(coalesce(p_name, ''), '^\s+|\s+$', '', 'g'), '');
  why text := nullif(regexp_replace(coalesce(p_reason, ''), '^\s+|\s+$', '', 'g'), '');
  account uuid;
  account_role public.org_role;
  account_org uuid;
  account_name text;
  shared_org uuid;
  new_org uuid;
begin
  if not private.is_platform_owner(p_owner) then
    return query select 'not_owner'::text, null::uuid, null::uuid;
    return;
  end if;

  if coalesce(p_destination, '') not in ('shared_workspace_teacher', 'own_workspace_free')
     or address !~ '^[^@\s]+@[^@\s]+$'
     or length(address) > 320
     or char_length(coalesce(typed_name, '')) > 80
     or (p_destination = 'own_workspace_free'
         and (why is null or char_length(why) > 500)) then
    return query select 'invalid'::text, null::uuid, null::uuid;
    return;
  end if;

  select u.id into account
    from auth.users u
   where lower(u.email) = address
   order by u.created_at, u.id
   limit 1;
  if account is null then
    return query select 'no_account'::text, null::uuid, null::uuid;
    return;
  end if;

  -- The trigger makes every account a profile; make_instructor copes with one that has none, and
  -- so does this. Then the row is locked, so two adds at once cannot both act on it.
  insert into public.profiles (id, org_id, role) values (account, null, null)
  on conflict (id) do nothing;
  select p.role, p.org_id, p.display_name into account_role, account_org, account_name
    from public.profiles p
   where p.id = account
     for update;

  if account_role = 'student' then
    return query select 'student'::text, account, account_org;
    return;
  end if;

  if p_destination = 'shared_workspace_teacher' then
    -- make_instructor's lock and its org, so the two can never make two shared workspaces. A
    -- self-registered workspace is a teacher's own and is never taken for the shared one.
    perform pg_advisory_xact_lock(hashtext('learn.default_org'));
    select o.id into shared_org
      from public.orgs o
     where not o.self_registered
     order by o.created_at, o.id
     limit 1;
    if shared_org is null then
      insert into public.orgs (name) values ('LeaRN') returning id into shared_org;
    end if;

    if account_role is not null then
      return query select
        case when account_org = shared_org then 'already_added' else 'already_teaches' end,
        account, account_org;
      return;
    end if;

    update public.profiles p
       set org_id = shared_org,
           role = 'instructor',
           display_name = coalesce(nullif(btrim(p.display_name), ''), typed_name)
     where p.id = account;
    perform private.write_audit_event(
      p_owner, 'owner', 'owner_add_person', account, shared_org,
      jsonb_build_object('destination', p_destination)
    );
    return query select 'added'::text, account, shared_org;
    return;
  end if;

  -- own_workspace_free
  if account_role is not null then
    return query select 'already_teaches'::text, account, account_org;
    return;
  end if;

  account_name := coalesce(nullif(btrim(account_name), ''), typed_name);
  update public.profiles p set display_name = account_name where p.id = account;

  new_org := public.register_instructor(account, private.default_workspace_name(account_name));

  insert into public.access_grants (org_id, kind, reason, granted_by)
  values (new_org, 'exempt', why, 'owner:' || p_owner::text);

  perform private.write_audit_event(
    p_owner, 'owner', 'owner_add_person', account, new_org,
    jsonb_build_object('destination', p_destination)
  );

  return query select 'added'::text, account, new_org;
end;
$$;

revoke all on function public.owner_add_person(uuid, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.owner_add_person(uuid, text, text, text, text) to service_role;

-- ---------------------------------------------------------------------------
-- A person's history
-- ---------------------------------------------------------------------------

-- Their email log rows (kind, status, who caused it, the error kind) and every audit row about
-- them or by them, newest first, at most 200. No address: the log's recipient is not read.
create or replace function public.owner_person_history(p_owner uuid, p_profile uuid)
returns table (
  source text,
  at timestamptz,
  action text,
  status text,
  actor_profile_id uuid,
  actor_kind text,
  detail jsonb
)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not private.is_platform_owner(p_owner) then
    raise exception 'not a platform owner' using errcode = '42501';
  end if;

  return query
  select h.source, h.at, h.action, h.status, h.actor_profile_id, h.actor_kind, h.detail
    from (
      select 'email'::text as source,
             l.created_at as at,
             l.kind::text as action,
             l.status::text as status,
             l.caused_by as actor_profile_id,
             case
               when l.caused_by is null then 'system'
               when private.is_platform_owner(l.caused_by) then 'owner'
               else private.audit_actor_kind(l.caused_by)
             end as actor_kind,
             jsonb_strip_nulls(jsonb_build_object('error_kind', l.error_kind)) as detail,
             0::bigint as tie
        from private.email_log l
       where l.profile_id = p_profile
      union all
      select 'audit'::text,
             e.created_at,
             e.action,
             null::text,
             e.actor_profile_id,
             e.actor_kind,
             e.detail,
             e.id
        from private.audit_events e
       where e.subject_profile_id = p_profile
          or e.actor_profile_id = p_profile
    ) h
   order by h.at desc, h.tie desc
   limit 200;
end;
$$;

revoke all on function public.owner_person_history(uuid, uuid) from public, anon, authenticated;
grant execute on function public.owner_person_history(uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Change role
-- ---------------------------------------------------------------------------

create or replace function public.owner_set_role(p_owner uuid, p_profile uuid, p_role text)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  account_role public.org_role;
  account_org uuid;
begin
  if not private.is_platform_owner(p_owner) then
    return 'not_owner';
  end if;
  if coalesce(p_role, '') not in ('instructor', 'admin') then
    return 'invalid';
  end if;

  -- Profile, then org: the order remove_org_member and accept_org_invite take them in.
  select p.role, p.org_id into account_role, account_org
    from public.profiles p where p.id = p_profile
     for update;
  if not found or account_role is null then
    return 'not_found';
  end if;
  if account_role = 'student' then
    return 'student';
  end if;
  if account_role::text = p_role then
    return 'unchanged';
  end if;

  if account_role = 'admin' then
    -- Under the org's lock, so two demotions at once cannot both leave it with none.
    perform 1 from public.orgs o where o.id = account_org for no key update;
    if not exists (
      select 1 from public.profiles p
       where p.org_id = account_org and p.role = 'admin' and p.id <> p_profile
    ) then
      return 'last_admin';
    end if;
  end if;

  perform set_config('learn.audit_handled', 'on', true);
  update public.profiles p set role = p_role::public.org_role where p.id = p_profile;
  perform set_config('learn.audit_handled', '', true);

  perform private.write_audit_event(
    p_owner, 'owner', 'owner_set_role', p_profile, account_org,
    jsonb_build_object('from_role', account_role, 'to_role', p_role)
  );
  return 'changed';
end;
$$;

revoke all on function public.owner_set_role(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.owner_set_role(uuid, uuid, text) to service_role;

-- ---------------------------------------------------------------------------
-- Remove from the shared workspace (ADR 0011's Remove)
-- ---------------------------------------------------------------------------

create or replace function public.owner_remove_from_shared_workspace(
  p_owner uuid,
  p_profile uuid
)
returns table (outcome text, org_id uuid)
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  account_role public.org_role;
  account_org uuid;
  account_name text;
  account_email text;
  shared boolean;
  new_org uuid;
begin
  if not private.is_platform_owner(p_owner) then
    return query select 'not_owner'::text, null::uuid;
    return;
  end if;

  select p.role, p.org_id, p.display_name into account_role, account_org, account_name
    from public.profiles p where p.id = p_profile
     for update;
  if not found or account_role is null then
    return query select 'not_found'::text, null::uuid;
    return;
  end if;
  if account_role = 'student' then
    return query select 'student'::text, null::uuid;
    return;
  end if;

  select not o.self_registered into shared
    from public.orgs o where o.id = account_org
     for no key update;
  if not coalesce(shared, false) then
    return query select 'not_shared'::text, account_org;
    return;
  end if;
  if account_role = 'admin' then
    return query select 'is_admin'::text, account_org;
    return;
  end if;

  perform set_config('learn.audit_handled', 'on', true);
  new_org := private.found_workspace(p_profile, private.default_workspace_name(account_name));
  perform set_config('learn.audit_handled', '', true);
  perform private.close_departed_teacher(p_profile, account_org);

  -- An invitation back into the shared workspace still waiting at their own address would undo
  -- the removal with one press.
  select lower(u.email::text) into account_email from auth.users u where u.id = p_profile;
  update public.org_invites i
     set revoked_at = now()
   where i.org_id = account_org
     and i.email = account_email
     and i.accepted_at is null
     and i.revoked_at is null;

  -- Supabase Auth's global sign-out is this delete, as in remove_org_member.
  begin
    delete from auth.sessions s where s.user_id = p_profile;
  exception when insufficient_privilege then
    raise warning 'owner_remove_from_shared_workspace could not end the sessions';
  end;

  perform private.write_audit_event(
    p_owner, 'owner', 'owner_remove_from_shared_workspace', p_profile, account_org,
    jsonb_build_object('from_org', account_org, 'to_org', new_org)
  );
  return query select 'removed'::text, new_org;
end;
$$;

revoke all on function public.owner_remove_from_shared_workspace(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.owner_remove_from_shared_workspace(uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Clear do-not-send
-- ---------------------------------------------------------------------------

-- Takes an address off the do-not-send list (ADR 0021 §3: only the owner lifts one). The row is
-- recorded against the account with that address, with the reason it was on the list.
create or replace function public.owner_clear_suppression(p_owner uuid, p_email text)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  clean text := lower(btrim(coalesce(p_email, '')));
  old_reason text;
  account uuid;
begin
  if not private.is_platform_owner(p_owner) then
    return 'not_owner';
  end if;
  if clean !~ '^[^@\s]+@[^@\s]+$' or length(clean) > 320 then
    return 'invalid';
  end if;

  delete from private.email_suppressions s where s.email = clean returning s.reason into old_reason;
  if not found then
    return 'not_suppressed';
  end if;

  select u.id into account
    from auth.users u where lower(u.email) = clean
   order by u.created_at, u.id
   limit 1;
  perform private.write_audit_event(
    p_owner, 'owner', 'owner_clear_suppression', account, null,
    jsonb_build_object('reason', old_reason)
  );
  return 'cleared';
end;
$$;

revoke all on function public.owner_clear_suppression(uuid, text) from public, anon, authenticated;
grant execute on function public.owner_clear_suppression(uuid, text) to service_role;

-- ---------------------------------------------------------------------------
-- The digest
-- ---------------------------------------------------------------------------

-- What the daily digest says, by section, at most 200 rows in each:
--   sign_up        accounts made since p_since: label is the name, else the address; detail
--                  the role, if any
--   bounce         email log rows that bounced or drew a complaint since p_since: label is the
--                  address while the log keeps it; detail 'bounced' or 'complained'
--   access_ending  free access (an access grant not revoked) ending within the next 14 days:
--                  label is the workspace; detail the grant's kind; at when it ends
--   sends          one row: `total` is how many emails the log has since p_since, suppressed
--                  ones aside, for the Resend plan's daily limit
create or replace function public.owner_digest_rows(p_since timestamptz)
returns table (
  section text,
  profile_id uuid,
  org_id uuid,
  label text,
  detail text,
  at timestamptz,
  total bigint
)
language plpgsql stable security definer set search_path = ''
as $$
begin
  return query
  (select 'sign_up'::text, u.id, p.org_id,
          coalesce(nullif(btrim(p.display_name), ''), u.email::text),
          p.role::text, u.created_at, null::bigint
     from auth.users u
     left join public.profiles p on p.id = u.id
    where u.created_at >= p_since
    order by u.created_at desc
    limit 200)
  union all
  (select 'bounce'::text, l.profile_id, null::uuid, l.recipient_email, l.status::text,
          l.updated_at, null::bigint
     from private.email_log l
    where l.status in ('bounced', 'complained') and l.updated_at >= p_since
    order by l.updated_at desc
    limit 200)
  union all
  (select 'access_ending'::text, null::uuid, g.org_id, o.name, g.kind, g.expires_at,
          null::bigint
     from public.access_grants g
     join public.orgs o on o.id = g.org_id
    where g.revoked_at is null
      and g.expires_at > now()
      and g.expires_at <= now() + interval '14 days'
    order by g.expires_at
    limit 200)
  union all
  (select 'sends'::text, null::uuid, null::uuid, null::text, null::text, now(), count(*)
     from private.email_log l
    where l.created_at >= p_since and l.status <> 'suppressed');
end;
$$;

revoke all on function public.owner_digest_rows(timestamptz) from public, anon, authenticated;
grant execute on function public.owner_digest_rows(timestamptz) to service_role;

-- Who the digest goes to: every platform owner with an address.
create or replace function public.owner_digest_recipients()
returns table (profile_id uuid, email text)
language sql stable security definer set search_path = ''
as $$
  select o.profile_id, u.email::text
    from private.platform_owners o
    join auth.users u on u.id = o.profile_id
   where u.email is not null
   order by o.added_at, o.profile_id;
$$;

revoke all on function public.owner_digest_recipients() from public, anon, authenticated;
grant execute on function public.owner_digest_recipients() to service_role;

-- ---------------------------------------------------------------------------
-- What pg_cron runs
-- ---------------------------------------------------------------------------

-- 20261012000000's private.call_workspace_sweep_route, for the digest's route: POSTs to
-- `learn_owner_digest_url` with `learn_cron_secret`, both read from Vault at run time. Answers
-- 'no_pg_net', 'no_vault', 'not_configured' or 'queued' and never raises. An https URL only: the
-- secret is never sent in the clear. Nobody but the superuser may call it.
create or replace function private.call_owner_digest_route() returns text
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
    into target_url using 'learn_owner_digest_url';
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
          -- Longer than the route's maxDuration (60 s): a full run is not reported as a timeout.
          65000;
  return 'queued';
end;
$$;

revoke all on function private.call_owner_digest_route()
  from public, anon, authenticated, service_role;

-- 'no_pg_cron', 'scheduled' or 'updated'. Idempotent; call it as postgres. Daily at 14:00 UTC
-- (morning in the Americas).
create or replace function private.schedule_owner_digest()
returns text
language plpgsql
set search_path = ''
as $$
declare
  job_name constant text := 'learn-owner-digest';
  job_schedule constant text := '0 14 * * *';
  job_command constant text := 'select private.call_owner_digest_route()';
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

revoke all on function private.schedule_owner_digest()
  from public, anon, authenticated, service_role;

select private.schedule_owner_digest();
