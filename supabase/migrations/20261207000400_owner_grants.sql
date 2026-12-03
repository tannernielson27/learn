-- Free access from the People page (#689, S18, ADR 0021 §7): the owner gives and revokes beta,
-- grandfathered and Program access from a person's row, and the founder is emailed (by the app).
--
-- ---------------------------------------------------------------------------
-- What the server calls (service_role only)
-- ---------------------------------------------------------------------------
--
--   owner_give_access(owner, org, kind, reason, ends)       beta or grandfathered, one workspace
--   owner_give_program(owner, founder_email, kind, band, teacher_cap, starts, ends,
--                      contract_ref, reason)                a Program trial or contract
--   owner_extend_program(owner, founder_email, ends)        a contract's new last day
--   owner_revoke_program(owner, founder_email, reason)      every open Program grant
--   owner_revoke_access(owner, grant_id, reason)            one beta, grandfathered or exempt
--   owner_list_free_access(owner)                           every active grant but a semester
--   owner_list_people(owner, ...)                           20261206000200's list, plus is_founder
--
-- Each checks `p_owner` against private.platform_owners again: the ones that change something
-- answer 'not_owner' and change nothing; the list raises 42501, as owner_list_people does. Each
-- change writes one row in private.audit_events (20261206000300) in the same transaction, with
-- the founder as its subject; a refusal writes none. No row holds an address.
--
-- None of them grants `exempt`. That kind is the shared workspace's and Add a person's
-- (owner_add_person, 20261206000200), and stays theirs.
--
-- Beta and grandfathered (`owner_give_access`): the row is the one redeem_beta_pass
-- (20261028000000, what scripts/beta-pass.mjs leads to) writes: org_id, kind, the reason, no plan,
-- no cap, no source_ref, granted_by 'owner:<p_owner>' (where a pass writes 'beta_pass:<id>'), and
-- an end only when the owner gives one (the end of that day in Mountain time, as #664's contracts
-- end). Answers, in the order they are checked:
--   not_owner | bad_kind (anything but beta or grandfathered) | bad_reason (none, or over 500
--   characters) | bad_dates (an end already past) | not_found (no such workspace) | has_access
--   (an unrevoked, unexpired grant of any kind) | paid_plan (a subscription that counts, as
--   org_has_access counts it) | granted
-- A grant of the same kind that ran out but was never revoked holds the one-open-grant-per-kind
-- index; it is closed at its own end and makes way, as grant_program does for a contract.
--
-- Program (`owner_give_program`, `owner_extend_program`, `owner_revoke_program`) CALL #664's
-- grant_program_trial, grant_program, extend_program and revoke_program (20261204000200) and
-- answer what they answer, so the rules (bands, one trial ever, a contract replacing a trial, the
-- Mountain-time end) live in one place. Only these are added around them: the owner check, the
-- kind (program_trial or program; anything else is bad_kind), 'paid_plan' when the workspace has a
-- counting subscription (scripts/program.mjs stops there too; the script's
-- --replace-subscription stays the way to replace one), 'bad_ref' for a contract with no
-- reference (grant_program raises for it; the page wants an answer), a contract's start defaulting
-- to today in Mountain time, 'invalid' for a reason over 500 characters, and the audit row. A
-- trial is 30 days, as #664 has it; the page asks for no end date for a trial. granted_by is
-- 'program:owner:<p_owner>' (#664 prefixes its created_by with 'program:').
--
-- `owner_revoke_access` revokes one grant by id and answers its workspace, kind and founder, for
-- the email: revoked | not_owner | not_found | already_ended (revoked or expired) | program (a
-- program or program_trial grant: revoke it through owner_revoke_program) | not_free (a semester
-- pass, which was paid for) | shared (an exempt grant on the shared workspace, never revoked
-- here) | bad_reason (over 500 characters).
--
-- Safe to replay: every function is `create or replace` with its grants restated, except
-- owner_list_people, which gains a column and so is dropped if it exists and made again (a
-- returns-table function cannot gain columns in place). No table changes, no data is written.
-- Depends on 20261027000000, 20261028000000, 20261203000100, 20261204000200, 20261206000200 and
-- 20261206000300. No merged migration is edited.

-- ---------------------------------------------------------------------------
-- Helpers (owner only)
-- ---------------------------------------------------------------------------

-- Whether a workspace's Stripe subscription counts, as org_has_access counts it: trialing, active
-- or past_due in this deployment's livemode.
create or replace function private.owner_org_subscription_counts(p_org uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce((
    select b.status in ('trialing', 'active', 'past_due')
           and b.livemode = (select c.livemode from private.billing_config c where c.id)
      from public.workspace_billing b
     where b.org_id = p_org
  ), false);
$$;

revoke all on function private.owner_org_subscription_counts(uuid)
  from public, anon, authenticated, service_role;

-- A reason as stored: trimmed, null when empty.
create or replace function private.owner_clean_reason(p_reason text) returns text
language sql immutable set search_path = ''
as $$
  select nullif(regexp_replace(coalesce(p_reason, ''), '^\s+|\s+$', '', 'g'), '');
$$;

revoke all on function private.owner_clean_reason(text)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Beta and grandfathered
-- ---------------------------------------------------------------------------

create or replace function public.owner_give_access(
  p_owner uuid,
  p_org uuid,
  p_kind text,
  p_reason text,
  p_ends date default null
)
returns table (outcome text, grant_id uuid, expires_at timestamptz)
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  why text := private.owner_clean_reason(p_reason);
  ends_at timestamptz := case when p_ends is not null then private.program_day_end(p_ends) end;
  founder uuid;
  new_id uuid;
begin
  if not private.is_platform_owner(p_owner) then
    return query select 'not_owner'::text, null::uuid, null::timestamptz;
    return;
  end if;
  if coalesce(p_kind, '') not in ('beta', 'grandfathered') then
    return query select 'bad_kind'::text, null::uuid, null::timestamptz;
    return;
  end if;
  if why is null or length(why) > 500 then
    return query select 'bad_reason'::text, null::uuid, null::timestamptz;
    return;
  end if;
  if ends_at is not null and ends_at <= now() then
    return query select 'bad_dates'::text, null::uuid, null::timestamptz;
    return;
  end if;

  -- Serializes this workspace's grants, as #664's functions do.
  select o.founder_id into founder from public.orgs o where o.id = p_org for no key update;
  if not found then
    return query select 'not_found'::text, null::uuid, null::timestamptz;
    return;
  end if;

  if exists (
    select 1 from public.access_grants g
     where g.org_id = p_org
       and g.revoked_at is null
       and (g.expires_at is null or g.expires_at > now())
  ) then
    return query select 'has_access'::text, null::uuid, null::timestamptz;
    return;
  end if;
  if private.owner_org_subscription_counts(p_org) then
    return query select 'paid_plan'::text, null::uuid, null::timestamptz;
    return;
  end if;

  -- A grant of this kind that ran out unrevoked still holds the open-grant index: closed at its
  -- own end.
  update public.access_grants g
     set revoked_at = least(g.expires_at, now())
   where g.org_id = p_org and g.kind = p_kind
     and g.revoked_at is null and g.expires_at is not null and g.expires_at <= now();

  insert into public.access_grants as g (org_id, kind, reason, granted_by, expires_at)
  values (p_org, p_kind, why, 'owner:' || p_owner::text, ends_at)
  returning g.id into new_id;

  perform private.write_audit_event(
    p_owner, 'owner', 'owner_give_access', founder, p_org,
    jsonb_strip_nulls(jsonb_build_object(
      'kind', p_kind, 'grant_id', new_id, 'ends_on', p_ends, 'reason', left(why, 500)
    ))
  );

  return query select 'granted'::text, new_id, ends_at;
end;
$$;

revoke all on function public.owner_give_access(uuid, uuid, text, text, date)
  from public, anon, authenticated;
grant execute on function public.owner_give_access(uuid, uuid, text, text, date)
  to service_role;

-- ---------------------------------------------------------------------------
-- Program, through #664's functions
-- ---------------------------------------------------------------------------

create or replace function public.owner_give_program(
  p_owner uuid,
  p_founder_email text,
  p_kind text,
  p_band text,
  p_teacher_cap integer default null,
  p_starts date default null,
  p_ends date default null,
  p_contract_ref text default null,
  p_reason text default null
)
returns table (outcome text, grant_id uuid, expires_at timestamptz)
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  why text := private.owner_clean_reason(p_reason);
  ref text := private.owner_clean_reason(p_contract_ref);
  made_by text := 'owner:' || coalesce(p_owner::text, '');
  target_org uuid;
  founder uuid;
  answer record;
begin
  if not private.is_platform_owner(p_owner) then
    return query select 'not_owner'::text, null::uuid, null::timestamptz;
    return;
  end if;
  if coalesce(p_kind, '') not in ('program_trial', 'program') then
    return query select 'bad_kind'::text, null::uuid, null::timestamptz;
    return;
  end if;
  if length(why) > 500 then
    return query select 'invalid'::text, null::uuid, null::timestamptz;
    return;
  end if;
  if p_kind = 'program' and (ref is null or length(ref) > 200) then
    return query select 'bad_ref'::text, null::uuid, null::timestamptz;
    return;
  end if;

  target_org := private.program_founder_org(p_founder_email);
  if target_org is not null and private.owner_org_subscription_counts(target_org) then
    return query select 'paid_plan'::text, null::uuid, null::timestamptz;
    return;
  end if;

  if p_kind = 'program_trial' then
    select * into answer
      from public.grant_program_trial(p_founder_email, p_band, p_teacher_cap, why, made_by);
  else
    select * into answer
      from public.grant_program(
        p_founder_email, p_band, p_teacher_cap,
        coalesce(p_starts, (now() at time zone 'America/Denver')::date),
        p_ends, why, ref, made_by
      );
  end if;

  if answer.status = 'granted' then
    select o.founder_id into founder from public.orgs o where o.id = target_org;
    perform private.write_audit_event(
      p_owner, 'owner', 'owner_give_program', founder, target_org,
      jsonb_strip_nulls(jsonb_build_object(
        'kind', p_kind, 'grant_id', answer.grant_id, 'band', upper(btrim(p_band)),
        'ends_on', case when p_kind = 'program' then p_ends end, 'reason', why
      ))
    );
  end if;

  return query select answer.status::text, answer.grant_id::uuid, answer.expires_at::timestamptz;
end;
$$;

revoke all on function
  public.owner_give_program(uuid, text, text, text, integer, date, date, text, text)
  from public, anon, authenticated;
grant execute on function
  public.owner_give_program(uuid, text, text, text, integer, date, date, text, text)
  to service_role;

create or replace function public.owner_extend_program(
  p_owner uuid,
  p_founder_email text,
  p_ends date
)
returns table (outcome text, expires_at timestamptz)
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  target_org uuid;
  founder uuid;
  answer record;
begin
  if not private.is_platform_owner(p_owner) then
    return query select 'not_owner'::text, null::timestamptz;
    return;
  end if;

  select * into answer from public.extend_program(p_founder_email, p_ends);

  if answer.status = 'extended' then
    target_org := private.program_founder_org(p_founder_email);
    select o.founder_id into founder from public.orgs o where o.id = target_org;
    perform private.write_audit_event(
      p_owner, 'owner', 'owner_extend_program', founder, target_org,
      jsonb_build_object('kind', 'program', 'ends_on', p_ends)
    );
  end if;

  return query select answer.status::text, answer.expires_at::timestamptz;
end;
$$;

revoke all on function public.owner_extend_program(uuid, text, date)
  from public, anon, authenticated;
grant execute on function public.owner_extend_program(uuid, text, date) to service_role;

create or replace function public.owner_revoke_program(
  p_owner uuid,
  p_founder_email text,
  p_reason text default null
)
returns table (outcome text, grants_revoked integer)
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  why text := private.owner_clean_reason(p_reason);
  target_org uuid;
  founder uuid;
  answer record;
begin
  if not private.is_platform_owner(p_owner) then
    return query select 'not_owner'::text, 0;
    return;
  end if;
  if length(why) > 500 then
    return query select 'bad_reason'::text, 0;
    return;
  end if;

  -- Read before revoking: revoke_program names the workspace the same way.
  target_org := private.program_founder_org(p_founder_email);
  select * into answer from public.revoke_program(p_founder_email);

  if answer.status = 'revoked' and answer.grants_revoked > 0 then
    select o.founder_id into founder from public.orgs o where o.id = target_org;
    perform private.write_audit_event(
      p_owner, 'owner', 'owner_revoke_program', founder, target_org,
      jsonb_strip_nulls(jsonb_build_object(
        'kind', 'program', 'grants_revoked', answer.grants_revoked, 'reason', why
      ))
    );
  end if;

  return query select answer.status::text, answer.grants_revoked::integer;
end;
$$;

revoke all on function public.owner_revoke_program(uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.owner_revoke_program(uuid, text, text) to service_role;

-- ---------------------------------------------------------------------------
-- Revoking one grant
-- ---------------------------------------------------------------------------

create or replace function public.owner_revoke_access(
  p_owner uuid,
  p_grant_id uuid,
  p_reason text default null
)
returns table (outcome text, org_id uuid, kind text, founder_profile_id uuid)
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  why text := private.owner_clean_reason(p_reason);
  found_grant public.access_grants%rowtype;
  shared boolean;
  founder uuid;
begin
  if not private.is_platform_owner(p_owner) then
    return query select 'not_owner'::text, null::uuid, null::text, null::uuid;
    return;
  end if;
  if length(why) > 500 then
    return query select 'bad_reason'::text, null::uuid, null::text, null::uuid;
    return;
  end if;

  select g.* into found_grant from public.access_grants g where g.id = p_grant_id;
  if not found then
    return query select 'not_found'::text, null::uuid, null::text, null::uuid;
    return;
  end if;

  select not o.self_registered, o.founder_id into shared, founder
    from public.orgs o where o.id = found_grant.org_id
     for no key update;
  -- Under the lock, so two revokes cannot both answer revoked.
  select g.* into found_grant from public.access_grants g where g.id = p_grant_id;

  if found_grant.revoked_at is not null
     or (found_grant.expires_at is not null and found_grant.expires_at <= now()) then
    return query select 'already_ended'::text, found_grant.org_id, found_grant.kind, founder;
    return;
  end if;
  if found_grant.kind in ('program', 'program_trial') then
    return query select 'program'::text, found_grant.org_id, found_grant.kind, founder;
    return;
  end if;
  if found_grant.kind = 'semester' then
    return query select 'not_free'::text, found_grant.org_id, found_grant.kind, founder;
    return;
  end if;
  if found_grant.kind = 'exempt' and coalesce(shared, false) then
    return query select 'shared'::text, found_grant.org_id, found_grant.kind, founder;
    return;
  end if;

  update public.access_grants g set revoked_at = now() where g.id = p_grant_id;

  perform private.write_audit_event(
    p_owner, 'owner', 'owner_revoke_access', founder, found_grant.org_id,
    jsonb_strip_nulls(jsonb_build_object(
      'kind', found_grant.kind, 'grant_id', p_grant_id, 'reason', why
    ))
  );

  return query select 'revoked'::text, found_grant.org_id, found_grant.kind, founder;
end;
$$;

revoke all on function public.owner_revoke_access(uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function public.owner_revoke_access(uuid, uuid, text) to service_role;

-- ---------------------------------------------------------------------------
-- The Free access list
-- ---------------------------------------------------------------------------

-- Every grant that counts today (unrevoked, unexpired), but a semester pass (paid for, not
-- free): the workspace, its founder and their address, the kind, cap and end, who granted it,
-- why, and a contract's reference. Soonest end first; open-ended last.
create or replace function public.owner_list_free_access(p_owner uuid)
returns table (
  grant_id uuid,
  org_id uuid,
  workspace_name text,
  founder_profile_id uuid,
  founder_email text,
  kind text,
  teacher_cap integer,
  expires_at timestamptz,
  created_at timestamptz,
  granted_by text,
  reason text,
  contract_ref text
)
language plpgsql stable security definer set search_path = ''
as $$
#variable_conflict use_column
begin
  if not private.is_platform_owner(p_owner) then
    raise exception 'not a platform owner' using errcode = '42501';
  end if;

  return query
  select g.id, g.org_id, o.name, o.founder_id, u.email::text, g.kind, g.teacher_cap,
         g.expires_at, g.created_at, g.granted_by, g.reason, g.source_ref
    from public.access_grants g
    join public.orgs o on o.id = g.org_id
    left join auth.users u on u.id = o.founder_id
   where g.revoked_at is null
     and (g.expires_at is null or g.expires_at > now())
     and g.kind <> 'semester'
   order by g.expires_at asc nulls last, g.created_at, o.name, g.id;
end;
$$;

revoke all on function public.owner_list_free_access(uuid) from public, anon, authenticated;
grant execute on function public.owner_list_free_access(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- The People list, with whether each person started their workspace
-- ---------------------------------------------------------------------------

-- 20261206000200's owner_list_people, unchanged but for `is_founder` before total_count: the
-- People page offers free access on the row of the person who started a workspace.
drop function if exists public.owner_list_people(uuid, text, integer, integer);

create function public.owner_list_people(
  p_owner uuid,
  p_search text default null,
  p_limit integer default 50,
  p_offset integer default 0
)
returns table (
  profile_id uuid,
  email text,
  display_name text,
  role text,
  org_id uuid,
  org_name text,
  org_shared boolean,
  access_source text,
  access_plan text,
  access_status text,
  access_ends_at timestamptz,
  email_confirmed boolean,
  created_at timestamptz,
  last_sign_in_at timestamptz,
  last_email_kind text,
  last_email_status text,
  last_email_at timestamptz,
  is_founder boolean,
  total_count bigint
)
language plpgsql stable security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  needle text := lower(btrim(coalesce(p_search, '')));
  pattern text;
begin
  if not private.is_platform_owner(p_owner) then
    raise exception 'not a platform owner' using errcode = '42501';
  end if;
  pattern := '%' || replace(replace(replace(left(needle, 200), '\', '\\'), '%', '\%'), '_', '\_')
             || '%';

  return query
  select u.id,
         u.email::text,
         p.display_name,
         p.role::text,
         o.id,
         o.name,
         coalesce(not o.self_registered, false),
         plan.source,
         plan.plan,
         case when plan.source = 'subscription' then b.status end,
         plan.ends_at,
         (u.email_confirmed_at is not null
           and coalesce(u.raw_app_meta_data ->> 'learn_email_unconfirmed', '') <> 'true'),
         u.created_at,
         u.last_sign_in_at,
         latest.kind::text,
         latest.status::text,
         latest.created_at,
         coalesce(o.founder_id = u.id and p.role in ('instructor', 'admin'), false),
         count(*) over ()
    from auth.users u
    left join public.profiles p on p.id = u.id
    left join public.orgs o on o.id = p.org_id
    left join lateral (
      select op.plan, op.source, op.ends_at from private.org_plan(o.id) op
    ) plan on o.id is not null
    left join public.workspace_billing b on b.org_id = o.id
    left join lateral (
      select l.kind, l.status, l.created_at
        from private.email_log l
       where l.profile_id = u.id
       order by l.created_at desc, l.id desc
       limit 1
    ) latest on true
   where needle = ''
      or lower(coalesce(u.email, '')) like pattern
      or lower(coalesce(p.display_name, '')) like pattern
   order by u.created_at desc, u.id
   limit greatest(1, least(coalesce(p_limit, 50), 200))
  offset greatest(0, coalesce(p_offset, 0));
end;
$$;

revoke all on function public.owner_list_people(uuid, text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.owner_list_people(uuid, text, integer, integer) to service_role;
