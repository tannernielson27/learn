-- Platform owners, the People list and Add a person (#687, S18, ADR 0021 §1).
--
-- ---------------------------------------------------------------------------
-- Who is a platform owner
-- ---------------------------------------------------------------------------
--
-- A row in `private.platform_owners`, written only from the SQL editor (docs/05 §7.6):
--
--     insert into private.platform_owners (profile_id, note)
--     select id, 'owner' from auth.users where lower(email) = lower('<owner address>')
--     on conflict (profile_id) do nothing;
--
-- No page, function or API adds or removes an owner. RLS is on with no policy, and no API role
-- has any grant on the table, the service role included. Being an owner is not the workspace
-- `admin` role and is independent of any workspace.
--
-- ---------------------------------------------------------------------------
-- What the server calls (service_role only)
-- ---------------------------------------------------------------------------
--
--   public.is_platform_owner(p_profile)          whether the account is an owner. Every /owner
--                                                page and action asks it, with the verified id.
--   public.owner_list_people(p_owner, ...)       the People page's list. Raises 42501 unless
--                                                p_owner is an owner.
--   public.owner_add_person(p_owner, ...)        Add a person: makes an account the app has just
--                                                made (or a role-less one it found) a teacher.
--                                                Answers 'not_owner' unless p_owner is an owner.
--
-- They are in `public` because PostgREST exposes no other schema, and the service role has no
-- USAGE on `private`; the check itself is `private.is_platform_owner`, which no API role may
-- call. The caller is the app's server, naming the owner it has verified from the session; each
-- function checks that owner again, so a server bug that passed the wrong id gets nothing.
--
-- `owner_add_person` answers one word, which the app turns into a sentence:
--   added            done; profile_id and org_id say where
--   already_added    the shared workspace, and they already teach there; nothing changed
--   not_owner        p_owner is not a platform owner; nothing changed
--   no_account       no account has the address (the app makes it first)
--   student          the account is a student: never promoted (as make_instructor refuses)
--   already_teaches  the account teaches in another workspace, or, for a workspace of their own,
--                    already teaches anywhere: never moved and never given a second workspace
--   invalid          an unknown destination, something that is not an address, a name over 80
--                    characters, or a workspace of their own with no reason (or one over 500)
--
-- Destinations:
--   shared_workspace_teacher  exactly what `private.make_instructor` does for an account with no
--                             role: the shared LeaRN workspace (made if there is none, under the
--                             same lock), role instructor. An admin there stays an admin.
--   own_workspace_free        `register_instructor`'s path: a new self-registered workspace named
--                             after them and founded by them, plus an `exempt` access grant (free
--                             access, 10 teachers), granted_by 'owner:<p_owner>', reason given.
--
-- `private.make_instructor` stays, unchanged, as the SQL editor fallback for one release.
--
-- Safe to replay on a fresh project: the table is created only if missing, the functions are
-- replaced, and the grants and revokes restated. No data is written.

-- ---------------------------------------------------------------------------
-- The owners
-- ---------------------------------------------------------------------------

create table if not exists private.platform_owners (
  profile_id uuid primary key references public.profiles (id) on delete cascade,
  added_at timestamptz not null default now(),
  -- Free text for whoever reads the table in the SQL editor. Never shown in the app.
  note text check (note is null or length(note) <= 200)
);

revoke all on private.platform_owners from public, anon, authenticated, service_role;
alter table private.platform_owners enable row level security;

comment on table private.platform_owners is
  'Platform owners (ADR 0021): who may open /owner. Written only from the SQL editor. RLS on, no '
  'policy, no grant to any API role.';

-- ---------------------------------------------------------------------------
-- The owner check
-- ---------------------------------------------------------------------------

create or replace function private.is_platform_owner(p_profile uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select p_profile is not null
     and exists (select 1 from private.platform_owners o where o.profile_id = p_profile);
$$;

revoke all on function private.is_platform_owner(uuid)
  from public, anon, authenticated, service_role;

create or replace function public.is_platform_owner(p_profile uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select private.is_platform_owner(p_profile);
$$;

revoke all on function public.is_platform_owner(uuid) from public, anon, authenticated;
grant execute on function public.is_platform_owner(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- The People list
-- ---------------------------------------------------------------------------

-- Every account, newest first: address, name, role, workspace (and whether it is the shared one),
-- access as private.org_plan decides it, whether the address is confirmed (Auth has it confirmed
-- and the app's own `learn_email_unconfirmed` mark is gone), sign-up and last sign-in, and the
-- latest email in the log. `p_search` matches the address or the name, any case, literally.
-- `p_limit` is 1 to 200 (default 50); `total_count` is the whole match, for paging.
create or replace function public.owner_list_people(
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

-- ---------------------------------------------------------------------------
-- Add a person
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

  return query select 'added'::text, account, new_org;
end;
$$;

revoke all on function public.owner_add_person(uuid, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.owner_add_person(uuid, text, text, text, text) to service_role;
