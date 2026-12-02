-- Plans and teacher caps (#659, milestone S17: Plans, ADR 0020). Owner decisions 2026-12-02:
-- three plans, Individual (1 teacher), Team (up to 5) and Program (a band: S 15, M 40, L 80, or
-- an explicit XL cap), sold through six Stripe lookup keys. Semester passes and Program trials
-- and contracts are access grants. Exempt, grandfathered and beta workspaces, and workspaces
-- with no plan, keep 10 teachers. Nobody is removed for being over a cap: an invitation is
-- refused, nothing else.
--
-- BILLING ENFORCEMENT IS UNCHANGED. private.org_has_access, the write gate and
-- billing_config.enforced are not touched. The new grant kinds count for org_has_access like
-- every other unrevoked, unexpired grant, because it counts any grant.
--
-- What changes for a workspace when this is pushed: its teacher cap, read by create_org_invite
-- and accept_org_invite, is now its plan's. A workspace subscribed on learn_monthly_v1 (the one
-- live price, now Team monthly) drops from 10 to 5. Run the read-only query in the PR
-- description on production first, to list every workspace whose new cap is below its members
-- plus pending invitations.
--
-- ---------------------------------------------------------------------------
-- What each object is
-- ---------------------------------------------------------------------------
--
--   public.access_grants       Gains the kinds `semester` (a one-time Individual or Team pass,
--                              5 months), `program_trial` and `program` (an owner-issued Program
--                              trial or contract), and three columns:
--                                plan         individual, team or program; null for the legacy
--                                             kinds (exempt, grandfathered, beta). A semester
--                                             pass is individual or team; the program kinds are
--                                             program.
--                                teacher_cap  1 to 500; null for the legacy kinds, required for
--                                             the new ones.
--                                source_ref   what made the grant (a Checkout Session id, a
--                                             contract reference), unique where not null, so a
--                                             redelivered webhook cannot grant twice.
--                              Still at most one unrevoked grant per workspace and kind. A
--                              teacher of the workspace reads plan and teacher_cap as they read
--                              kind and expires_at; never source_ref, reason or granted_by.
--   private.billing_prices     One row per Stripe lookup key: its plan (individual or team), its
--                              cadence (month, year or semester) and its teacher cap. Seeded
--                              with the six keys. No client reads it.
--
-- ---------------------------------------------------------------------------
-- Functions
-- ---------------------------------------------------------------------------
--
-- private.org_plan(p_org uuid)
--   returns table (plan text, teacher_cap integer, source text, ends_at timestamptz) OWNER ONLY
--   One row, always. The first of these that counts, in this order:
--     1. a `program` grant              plan 'program', its cap, source 'program'
--     2. a `program_trial` grant        plan 'program', its cap, source 'program_trial'
--     3. a subscription                 the plan and cap billing_prices gives its lookup key;
--                                       an unknown key (or none) gives plan null and 10, so a
--                                       stray price never shrinks a workspace; source
--                                       'subscription', ends_at its current_period_end
--     4. a `semester` grant             its plan and cap, source 'semester'
--     5. exempt, grandfathered, beta    plan 'legacy', 10, source the kind
--     6. nothing                        plan null, 10, source 'none', ends_at null
--   A grant counts while unrevoked and unexpired; ends_at is its expires_at. A subscription
--   counts while trialing, active or past_due in this deployment's livemode, as org_has_access
--   counts it.
--
-- public.create_org_invite, public.accept_org_invite                       SERVICE ROLE ONLY
--   Redefined from their latest definitions (20261010000000_workspace_follow_ups.sql and
--   20261011000000_workspace_remove_and_move.sql) with one change each: the member cap is
--   org_plan's teacher_cap, read under the workspace lock, instead of the constant 10. Members
--   and pending invitations are counted exactly as before (members against the cap, pending
--   invitations against their own 10), with the same refusals ('members_full').
--
-- public.workspace_access()                                                  authenticated
--   Its eight columns unchanged and in order, then plan and teacher_cap (org_plan's) and
--   grant_ends_at (the counting grant's expires_at). The counting grant, reported as grant_kind,
--   is now chosen in the order program, program_trial, semester, exempt, grandfathered, beta, so
--   a workspace with only legacy grants reports what it did before. Dropped and made again
--   (a returns-table function cannot gain columns in place); grants and comment restated.
--
-- Safe to replay: columns, tables and indexes only if missing, constraints dropped and remade,
-- the price rows inserted on conflict do nothing, functions created or replaced (workspace_access
-- dropped if it exists first) with their grants restated. No merged migration is edited.

-- ---------------------------------------------------------------------------
-- Access grants: new kinds, plan, cap, source_ref
-- ---------------------------------------------------------------------------

alter table public.access_grants
  add column if not exists plan text,
  add column if not exists teacher_cap integer,
  add column if not exists source_ref text;

alter table public.access_grants drop constraint if exists access_grants_kind_check;
alter table public.access_grants add constraint access_grants_kind_check check (kind in (
  'exempt', 'grandfathered', 'beta', 'semester', 'program_trial', 'program'));

alter table public.access_grants drop constraint if exists access_grants_teacher_cap_check;
alter table public.access_grants add constraint access_grants_teacher_cap_check
  check (teacher_cap between 1 and 500);

-- A legacy grant has no plan and no cap; a new one has both, and the plan fits the kind.
alter table public.access_grants drop constraint if exists access_grants_plan_check;
alter table public.access_grants add constraint access_grants_plan_check check (
  case
    when kind in ('exempt', 'grandfathered', 'beta') then plan is null and teacher_cap is null
    when kind = 'semester' then plan in ('individual', 'team') and teacher_cap is not null
    else plan = 'program' and teacher_cap is not null
  end
);

create unique index if not exists access_grants_source_ref_key
  on public.access_grants (source_ref) where source_ref is not null;

revoke all on public.access_grants from public, anon, authenticated;
grant select, insert, update, delete on public.access_grants to service_role;
-- A list: source_ref, reason and granted_by stay unreadable to a teacher.
grant select (org_id, kind, expires_at, revoked_at, created_at, plan, teacher_cap)
  on public.access_grants to authenticated;

comment on table public.access_grants is
  'Free or prepaid access that does not come from a Stripe subscription (#517, #659): exempt, '
  'grandfathered, beta, semester, program_trial, program. Counts while revoked_at is null and '
  'expires_at is null or in the future. Revoke, never delete. Teachers of the workspace read '
  'kind, plan, teacher_cap and dates, never source_ref, reason or granted_by.';
comment on column public.access_grants.plan is
  'individual, team or program for the semester and program kinds; null for exempt, '
  'grandfathered and beta (they keep 10 teachers).';
comment on column public.access_grants.teacher_cap is
  'The most teachers the workspace may hold while this grant decides its plan (1 to 500). Null '
  'for the legacy kinds.';
comment on column public.access_grants.source_ref is
  'What made the grant (a Checkout Session id, a contract reference). Unique where set. Never '
  'readable by a teacher.';

-- ---------------------------------------------------------------------------
-- Prices
-- ---------------------------------------------------------------------------

create table if not exists private.billing_prices (
  lookup_key text primary key,
  plan text not null,
  cadence text not null,
  teacher_cap integer not null,
  created_at timestamptz not null default now(),
  constraint billing_prices_plan_check check (plan in ('individual', 'team')),
  constraint billing_prices_cadence_check check (cadence in ('month', 'year', 'semester')),
  constraint billing_prices_teacher_cap_check check (teacher_cap between 1 and 500)
);

alter table private.billing_prices enable row level security;
revoke all on private.billing_prices from public, anon, authenticated, service_role;

insert into private.billing_prices (lookup_key, plan, cadence, teacher_cap) values
  ('learn_individual_monthly_v1', 'individual', 'month', 1),
  ('learn_individual_annual_v1', 'individual', 'year', 1),
  ('learn_individual_semester_v1', 'individual', 'semester', 1),
  -- The existing live price, now Team monthly.
  ('learn_monthly_v1', 'team', 'month', 5),
  ('learn_team_annual_v1', 'team', 'year', 5),
  ('learn_team_semester_v1', 'team', 'semester', 5)
on conflict (lookup_key) do nothing;

comment on table private.billing_prices is
  'Each Stripe lookup key''s plan, cadence and teacher cap (#659, ADR 0020). A key not listed '
  'here gives a subscription no plan and 10 teachers. Read only by private.org_plan and the '
  'owner.';

-- ---------------------------------------------------------------------------
-- The plan
-- ---------------------------------------------------------------------------

create or replace function private.org_plan(p_org uuid)
returns table (plan text, teacher_cap integer, source text, ends_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  with counting_grant as (
    select array_position(
             array['program', 'program_trial', null, 'semester', 'exempt', 'grandfathered',
                   'beta'],
             g.kind) as rank,
           case when g.kind in ('exempt', 'grandfathered', 'beta') then 'legacy'
                else g.plan end as plan,
           coalesce(g.teacher_cap, 10) as teacher_cap,
           g.kind as source,
           g.expires_at as ends_at
      from public.access_grants g
     where g.org_id = p_org
       and g.revoked_at is null
       and (g.expires_at is null or g.expires_at > now())
  ),
  counting_subscription as (
    -- Rank 3, between the program kinds and a semester pass. An unknown key keeps 10.
    select 3 as rank,
           pr.plan,
           coalesce(pr.teacher_cap, 10) as teacher_cap,
           'subscription'::text as source,
           b.current_period_end as ends_at
      from public.workspace_billing b
      left join private.billing_prices pr on pr.lookup_key = b.price_lookup_key
     where b.org_id = p_org
       and b.status in ('trialing', 'active', 'past_due')
       and b.livemode = (select c.livemode from private.billing_config c where c.id)
  ),
  candidates as (
    select * from counting_grant
    union all
    select * from counting_subscription
    union all
    select 8, null::text, 10, 'none'::text, null::timestamptz
  )
  select c.plan, c.teacher_cap, c.source, c.ends_at
    from candidates c
   order by c.rank
   limit 1;
$$;

-- Owner only, like org_has_access. Definer functions (the invitations, workspace_access) call it.
revoke all on function private.org_plan(uuid) from public, anon, authenticated, service_role;

comment on function private.org_plan(uuid) is
  'The workspace''s plan and teacher cap (#659, ADR 0020): program > program_trial > subscription '
  '(cap by billing_prices; unknown key 10) > semester > exempt/grandfathered/beta (legacy, 10) > '
  'none (null, 10). One row, always. Owner only.';

-- ---------------------------------------------------------------------------
-- Invitations read the cap
-- ---------------------------------------------------------------------------

-- 20261010000000_workspace_follow_ups.sql's create_org_invite, the latest; changes marked.
create or replace function public.create_org_invite(p_inviter uuid, p_email text)
returns table (status text, invite_id uuid, token text, expires_at timestamptz)
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  -- Changed (#659): the workspace's plan's teacher cap, read under the workspace lock below.
  member_cap integer;
  pending_cap constant integer := 10;
  daily_cap constant integer := 5;
  recipient_cap constant integer := 3;
  -- Clipped first, so no caller can make the patterns do much work. Trimmed of every kind of
  -- white space, tabs and line ends included, which btrim alone would leave.
  address text := lower(regexp_replace(left(coalesce(p_email, ''), 320), '^\s+|\s+$', '', 'g'));
  inviter_org uuid;
  inviter_role public.org_role;
  org_open boolean;
  refusal text;
  raw_token text;
  new_id uuid;
  new_expiry timestamptz;
begin
  select p.org_id, p.role into inviter_org, inviter_role
    from public.profiles p where p.id = p_inviter;
  if not found then
    raise exception 'no account has that id' using errcode = 'no_data_found';
  end if;
  if inviter_role is null or inviter_role not in ('instructor', 'admin') then
    raise exception 'only an instructor or admin can invite a colleague' using errcode = '42501';
  end if;

  -- Serializes this workspace's invitations and acceptances, so the caps below are exact.
  select o.self_registered into org_open
    from public.orgs o where o.id = inviter_org
    for no key update;
  -- Changed (#659): was the constant 10.
  select pl.teacher_cap into member_cap from private.org_plan(inviter_org) pl;

  -- One bare address and nothing else. The characters refused outright are the ones a mail
  -- provider reads as structure around an address (a display name, a list, a comment, a quoted
  -- part): `x<a@b.com>` or `a,b@c.com` could otherwise be delivered somewhere other than the
  -- address the invitation is stored under. Control characters go with them.
  if length(address) > 254
     or address ~ '[<>",;()\\[:cntrl:]\u0001-\u001F\u007F-\u009F]'
     or address !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    refusal := 'invalid_email';
  elsif not coalesce(org_open, false) then
    refusal := 'shared_workspace';
  elsif exists (
    select 1 from auth.users u
     where u.id = p_inviter
       and u.raw_app_meta_data -> 'learn_email_unconfirmed' = 'true'::jsonb
  ) then
    refusal := 'unconfirmed';
  elsif exists (
    select 1
      from public.profiles p
      join auth.users u on u.id = p.id
     where p.org_id = inviter_org
       and p.role in ('instructor', 'admin')
       and lower(u.email::text) = address
  ) then
    refusal := 'already_member';
  end if;

  if refusal is null then
    -- Serializes invitations to this one address across workspaces, so the recipient cap is
    -- exact. Taken after the org lock and released with the transaction: see the header.
    perform pg_advisory_xact_lock(hashtextextended('learn.org_invite_to|' || address, 0));

    -- An expired invitation to this address still holds the one-per-address index. Nobody can
    -- accept it, so it is closed here and a new one can take its place.
    update public.org_invites i
       set revoked_at = now()
     where i.org_id = inviter_org
       and i.email = address
       and i.accepted_at is null
       and i.revoked_at is null
       and i.expires_at <= now();

    if exists (
      select 1 from public.org_invites i
       where i.org_id = inviter_org
         and i.email = address
         and i.accepted_at is null
         and i.revoked_at is null
    ) then
      refusal := 'already_invited';
    elsif (
      select count(*) from public.profiles p
       where p.org_id = inviter_org and p.role in ('instructor', 'admin')
    ) >= member_cap then
      refusal := 'members_full';
    elsif (
      select count(*) from public.org_invites i
       where i.org_id = inviter_org
         and i.accepted_at is null
         and i.revoked_at is null
         and i.expires_at > now()
    ) >= pending_cap then
      refusal := 'invites_full';
    elsif (
      -- Every invitation counts, revoked ones too, so revoking does not buy another.
      select count(*) from public.org_invites i
       where i.invited_by = p_inviter and i.created_at > now() - interval '1 day'
    ) >= daily_cap then
      refusal := 'rate_limited';
    elsif (
      -- What the address has been sent, by anyone, in any workspace. Revoked ones count here
      -- too, so revoking does not buy another.
      select count(*) from public.org_invites i
       where i.email = address and i.created_at > now() - interval '1 day'
    ) >= recipient_cap then
      refusal := 'recipient_limited';
    end if;
  end if;

  if refusal is not null then
    return query select refusal, null::uuid, null::text, null::timestamptz;
    return;
  end if;

  raw_token := private.new_invite_token();
  insert into public.org_invites as i (org_id, email, token_hash, invited_by)
  values (inviter_org, address, private.org_invite_token_hash(raw_token), p_inviter)
  returning i.id, i.expires_at into new_id, new_expiry;

  return query select 'created'::text, new_id, raw_token, new_expiry;
end;
$$;

revoke all on function public.create_org_invite(uuid, text) from public, anon, authenticated;
grant execute on function public.create_org_invite(uuid, text) to service_role;

-- 20261011000000_workspace_remove_and_move.sql's accept_org_invite, the latest; changes marked.
create or replace function public.accept_org_invite(
  p_user uuid,
  token text,
  p_confirm_move boolean default false,
  p_leaving uuid default null
) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  -- Changed (#659): the joined workspace's plan's teacher cap, read under its lock.
  member_cap integer;
  candidate text := coalesce(token, '');
  found_invite uuid;
  invite_org uuid;
  account_role public.org_role;
  account_org uuid;
  -- The workspace this account teaches in now, or null for an account that does not teach.
  from_org uuid;
  account_email text;
  org_open boolean;
  invited_address text;
  was_accepted timestamptz;
  was_revoked timestamptz;
  ends_at timestamptz;
  refusal text;
begin
  -- Read without a lock, only to learn which workspace to lock. Its state is read again below.
  if candidate ~ '^[A-Za-z0-9_-]{32}$' then
    select i.id, i.org_id into found_invite, invite_org
      from public.org_invites i
     where i.token_hash = private.org_invite_token_hash(candidate);
  end if;
  if found_invite is null then
    return 'invalid';
  end if;

  -- The lock private.admit_to_class takes, and the role read under it: see 20261009010000.
  select p.role, p.org_id into account_role, account_org
    from public.profiles p where p.id = p_user
    for update;
  if not found then
    raise exception 'no account has that id' using errcode = 'no_data_found';
  end if;
  if account_role in ('instructor', 'admin') then
    from_org := account_org;
  end if;

  -- The workspace joined and, for a teacher, the one left: in id order. See "Locks" above.
  perform 1
     from public.orgs o
    where o.id = invite_org or o.id = from_org
    order by o.id
      for no key update;
  select o.self_registered into org_open from public.orgs o where o.id = invite_org;

  select i.email, i.accepted_at, i.revoked_at, i.expires_at
    into invited_address, was_accepted, was_revoked, ends_at
    from public.org_invites i where i.id = found_invite
    for update;
  if not found then
    -- The workspace was deleted while this call waited, and its invitations with it.
    return 'invalid';
  end if;

  if was_accepted is not null then
    return 'already_accepted';
  end if;
  if was_revoked is not null then
    return 'revoked';
  end if;
  if ends_at <= now() then
    return 'expired';
  end if;

  select lower(u.email::text) into account_email from auth.users u where u.id = p_user;
  if account_email is distinct from invited_address then
    return 'wrong_address';
  end if;
  if account_role = 'student' then
    return 'student';
  end if;
  if from_org is not null then
    refusal := private.org_move_refusal(p_user, from_org, invite_org);
    if refusal is not null then
      return refusal;
    end if;
  end if;
  if not coalesce(org_open, false) then
    return 'shared_workspace';
  end if;
  -- Changed (#659): was the constant 10.
  select pl.teacher_cap into member_cap from private.org_plan(invite_org) pl;
  if (
    select count(*) from public.profiles p
     where p.org_id = invite_org and p.role in ('instructor', 'admin')
  ) >= member_cap then
    return 'members_full';
  end if;
  -- The confirmation is for one workspace, the one the page named. An account that has since
  -- been removed from it, or moved, is in another now and has confirmed nothing about that one.
  if from_org is not null
     and (p_confirm_move is not true or p_leaving is distinct from from_org) then
    return 'move_needs_confirmation';
  end if;

  update public.profiles
     set org_id = invite_org, role = 'instructor'
   where id = p_user;
  update public.org_invites
     set accepted_at = now(), accepted_by = p_user
   where id = found_invite;

  if from_org is not null then
    perform private.close_departed_teacher(p_user, from_org);
    if not exists (
      select 1 from public.profiles p
       where p.org_id = from_org and p.role in ('instructor', 'admin')
    ) then
      -- Nobody teaches there now. Nothing is deleted; no invitation may lead into it.
      update public.org_invites
         set revoked_at = now()
       where org_id = from_org and accepted_at is null and revoked_at is null;
      update public.orgs set emptied_at = now() where id = from_org;
    end if;
  end if;

  return 'accepted';
end;
$$;

revoke all on function public.accept_org_invite(uuid, text, boolean, uuid)
  from public, anon, authenticated;
grant execute on function public.accept_org_invite(uuid, text, boolean, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- workspace_access gains plan, teacher_cap, grant_ends_at
-- ---------------------------------------------------------------------------

drop function if exists public.workspace_access();

create function public.workspace_access()
returns table (
  has_access boolean,
  source text,
  grant_kind text,
  status text,
  trial_end timestamptz,
  current_period_end timestamptz,
  cancel_at_period_end boolean,
  is_founder boolean,
  plan text,
  teacher_cap integer,
  grant_ends_at timestamptz
)
language sql stable security definer set search_path = ''
as $$
  with me as (
    select o.id as org_id, o.founder_id
      from public.orgs o
     where (select private.is_author())
       and o.id = (select private.current_org_id())
  ),
  counting_grant as (
    -- Changed (#659): the new kinds first, in org_plan's order. Legacy-only is as before.
    select g.kind, g.expires_at
      from public.access_grants g, me
     where g.org_id = me.org_id
       and g.revoked_at is null
       and (g.expires_at is null or g.expires_at > now())
     order by array_position(
                array['program', 'program_trial', 'semester', 'exempt', 'grandfathered',
                      'beta'],
                g.kind)
     limit 1
  ),
  subscription as (
    select b.status, b.trial_end, b.current_period_end, b.cancel_at_period_end
      from public.workspace_billing b, me
     where b.org_id = me.org_id
       and b.livemode = (select c.livemode from private.billing_config c where c.id)
  ),
  -- Added (#659).
  current_plan as (
    select pl.plan, pl.teacher_cap
      from me, private.org_plan(me.org_id) pl
  )
  select (cg.kind is not null or s.status in ('trialing', 'active', 'past_due')) as has_access,
         case
           when cg.kind is not null then 'grant'
           when s.status in ('trialing', 'active', 'past_due') then 'subscription'
           else 'none'
         end as source,
         cg.kind as grant_kind,
         s.status,
         s.trial_end,
         s.current_period_end,
         coalesce(s.cancel_at_period_end, false) as cancel_at_period_end,
         coalesce(me.founder_id = (select auth.uid()), false) as is_founder,
         cp.plan,
         cp.teacher_cap,
         cg.expires_at as grant_ends_at
    from me
    left join counting_grant cg on true
    left join subscription s on true
    left join current_plan cp on true;
$$;

revoke all on function public.workspace_access() from public, anon;
grant execute on function public.workspace_access() to authenticated;

comment on function public.workspace_access() is
  'The caller''s workspace''s billing state for the billing page, one row for a teacher (#517): '
  'has_access, source, grant_kind, the subscription''s status and dates, is_founder, then plan, '
  'teacher_cap and grant_ends_at (#659, private.org_plan). No row for a student or no role.';
