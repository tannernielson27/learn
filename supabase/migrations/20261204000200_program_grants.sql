-- Program trials and contracts (#664, milestone S17: Plans, ADR 0020). Owner decisions 2026-12-02:
-- Program is for nursing schools and is sold by the owner, never priced in the app. Its bands, by
-- teacher count, are S 15, M 40, L 80 and XL an explicit cap (1 to 500). A school gets one 30-day
-- free Program trial per workspace, no card. A signed contract is a `program` grant with a start
-- and an end date and a contract reference (an invoice id or a note); it replaces an open trial.
-- Several campuses are one grant per workspace sharing one contract reference.
--
-- The rules, all of them enforced here and not only in the script:
--
--   * Only the owner grants, extends, lists and revokes, through `scripts/program.mjs` with the
--     secret key. Every function below is the server's (service_role); no client may call one,
--     and nothing a teacher or student can call reads a contract reference, note or start date.
--   * A school is named by its founder's address: the workspace whose founder
--     (`orgs.founder_id`) has that address and still teaches in it, as redeem_beta_pass asks of a
--     beta pass. Anyone else (another teacher, a student, a founder who has moved to another
--     workspace, an unknown address) is 'unknown_founder'. Nothing is guessed.
--   * One trial per workspace, ever: a revoked or expired trial still counts (a history check,
--     not only open grants).
--   * Grants carry plan 'program', teacher_cap from the band, expires_at the trial's end (30
--     days) or the end of the contract's last day in America/Denver, source_ref the contract
--     reference (null for a trial), granted_by 'program:<created_by>' and the note as reason.
--   * Revoke, never delete.
--
-- NOTHING HERE IS ENFORCED. Billing enforcement stays off (billing_config.enforced is not
-- touched). A program grant counts for org_has_access like every unrevoked, unexpired grant, and
-- decides the workspace's plan and teacher cap through private.org_plan (20261203000100_plans:
-- program > program_trial > subscription > ...), which create_org_invite and accept_org_invite
-- read. A school with a Stripe subscription keeps it: `scripts/program.mjs contract` stops when
-- there is one, unless told to cancel it at the period's end.
--
-- ---------------------------------------------------------------------------
-- The contract
-- ---------------------------------------------------------------------------
--
-- public.grant_program_trial(p_founder_email text, p_band text, p_teacher_cap integer,
--                            p_note text, p_created_by text)
--   returns table (status text, grant_id uuid, expires_at timestamptz), one row. SERVICE ROLE ONLY
--     'granted'          a 30-day program_trial grant exists.
--     'unknown_founder'  the address is not a founder's who teaches in the workspace they started.
--     'bad_band'         not S, M, L or XL; XL without a cap from 1 to 500; S, M or L with a cap
--                        other than the band's.
--     'has_program'      the workspace has an open contract.
--     'trial_used'       the workspace has had a Program trial, revoked or not.
--
-- public.grant_program(p_founder_email text, p_band text, p_teacher_cap integer, p_starts date,
--                      p_ends date, p_note text, p_contract_ref text, p_created_by text)
--   returns table (status text, grant_id uuid, expires_at timestamptz), one row. SERVICE ROLE ONLY
--     'granted'          the contract's program grant exists; any open program_trial is revoked.
--     'unknown_founder', 'bad_band' as above.
--     'bad_dates'        a start or an end missing, the end on or before the start, or an end
--                        already past.
--     'has_program'      the workspace has an open contract (extend it, or revoke it first). A
--                        contract that has expired but was never revoked is closed here and makes
--                        way for the new one.
--   Raises 22023 for a missing contract reference (or one over 200 characters).
--
-- public.extend_program(p_founder_email text, p_ends date)
--   returns table (status text, expires_at timestamptz), one row.            SERVICE ROLE ONLY
--     'extended'         the workspace's latest unrevoked contract now ends at the end of p_ends.
--     'unknown_founder'  as above.   'no_program'  no unrevoked contract to extend.
--     'bad_dates'        no end, the end on or before the contract's start, or already past.
--
-- public.revoke_program(p_founder_email text)
--   returns table (status text, grants_revoked integer), one row.            SERVICE ROLE ONLY
--   'revoked' with the number of program and program_trial grants closed (0 the second time), or
--   'unknown_founder'. Nothing is deleted.
--
-- public.list_program_grants()                                               SERVICE ROLE ONLY
--   Every program and program_trial grant, newest first: id, org_id, workspace_name,
--   founder_email, kind, teacher_cap, starts_on, expires_at, revoked_at, created_at,
--   contract_ref, note, granted_by and state ('active', 'expired', 'revoked'). No Stripe ids and
--   no secrets.
--
-- public.program_workspace(p_founder_email text)                             SERVICE ROLE ONLY
--   The founder's workspace (no row for 'unknown_founder'): org_id, workspace_name and its
--   Stripe subscription as the webhook last synced it (subscription_id, subscription_status,
--   cancel_at_period_end, livemode) and subscription_counts (trialing, active or past_due in this
--   deployment's livemode, as org_has_access counts it). The script reads it before `contract`.
--
-- ---------------------------------------------------------------------------
-- What else changes
-- ---------------------------------------------------------------------------
--
--   public.access_grants.starts_on   A contract's first day, for the record (null for every
--                                    other kind). Access begins when the grant is made, as for
--                                    every grant; no teacher reads it.
--   access_grants_source_ref_key     Remade to leave out the program kind, so campuses share one
--                                    contract reference. A Checkout Session id (semester) stays
--                                    unique, so a redelivered webhook still cannot grant twice.
--
-- Safe to replay: the column only if missing, the constraint and index dropped and remade, every
-- function `create or replace` with its grants restated. Depends on 20261027000000 (access
-- grants, workspace billing), 20261011000000 (founder_id) and 20261203000100 (plan, teacher_cap,
-- source_ref, the program kinds). No merged migration is edited.

-- ---------------------------------------------------------------------------
-- Access grants: the contract's start, a shared contract reference
-- ---------------------------------------------------------------------------

alter table public.access_grants add column if not exists starts_on date;

alter table public.access_grants drop constraint if exists access_grants_starts_on_check;
alter table public.access_grants add constraint access_grants_starts_on_check
  check (starts_on is null or kind = 'program');

comment on column public.access_grants.starts_on is
  'A Program contract''s first day (#664), for the record; null for every other kind. Access '
  'begins when the grant is made. Never readable by a teacher.';

drop index if exists public.access_grants_source_ref_key;
create unique index access_grants_source_ref_key
  on public.access_grants (source_ref) where source_ref is not null and kind <> 'program';

-- ---------------------------------------------------------------------------
-- Helpers (owner only)
-- ---------------------------------------------------------------------------

-- The workspace a founder's address names, or null: its founder has the address (trimmed, lower
-- case) and still teaches in it. One workspace at most, since a profile is in one.
create or replace function private.program_founder_org(p_email text) returns uuid
language sql stable security definer set search_path = ''
as $$
  select o.id
    from auth.users u
    join public.profiles p on p.id = u.id
    join public.orgs o on o.id = p.org_id and o.founder_id = p.id
   where lower(btrim(u.email::text))
           = lower(regexp_replace(left(coalesce(p_email, ''), 320), '^\s+|\s+$', '', 'g'))
     and p.role in ('instructor', 'admin')
   limit 1;
$$;

revoke all on function private.program_founder_org(text)
  from public, anon, authenticated, service_role;

-- A band's teacher cap, or null for a bad band: S 15, M 40, L 80 (a cap, if given, must be the
-- band's), XL the cap given, 1 to 500.
create or replace function private.program_band_cap(p_band text, p_teacher_cap integer)
returns integer
language sql immutable set search_path = ''
as $$
  select case upper(btrim(coalesce(p_band, '')))
           when 'S' then case when coalesce(p_teacher_cap, 15) = 15 then 15 end
           when 'M' then case when coalesce(p_teacher_cap, 40) = 40 then 40 end
           when 'L' then case when coalesce(p_teacher_cap, 80) = 80 then 80 end
           when 'XL' then case when p_teacher_cap between 1 and 500 then p_teacher_cap end
         end;
$$;

revoke all on function private.program_band_cap(text, integer)
  from public, anon, authenticated, service_role;

-- The end of a day in Mountain time, where LeaRN's schools are (formatBillingDate's zone).
create or replace function private.program_day_end(p_day date) returns timestamptz
language sql immutable set search_path = ''
as $$
  select ((p_day + 1)::timestamp at time zone 'America/Denver');
$$;

revoke all on function private.program_day_end(date)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Trials
-- ---------------------------------------------------------------------------

create or replace function public.grant_program_trial(
  p_founder_email text,
  p_band text,
  p_teacher_cap integer,
  p_note text,
  p_created_by text
) returns table (status text, grant_id uuid, expires_at timestamptz)
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  clean_note text := nullif(btrim(coalesce(p_note, '')), '');
  granter text := 'program:' || left(coalesce(nullif(btrim(p_created_by), ''), 'owner'), 90);
  target_org uuid;
  cap integer := private.program_band_cap(p_band, p_teacher_cap);
  new_id uuid;
  new_expiry timestamptz;
begin
  if length(clean_note) > 500 then
    raise exception 'the note is over 500 characters' using errcode = '22023';
  end if;

  target_org := private.program_founder_org(p_founder_email);
  if target_org is null then
    return query select 'unknown_founder'::text, null::uuid, null::timestamptz;
    return;
  end if;
  if cap is null then
    return query select 'bad_band'::text, null::uuid, null::timestamptz;
    return;
  end if;

  -- Serializes this workspace's program grants, so two runs cannot both grant a trial.
  perform 1 from public.orgs o where o.id = target_org for no key update;

  if exists (
    select 1 from public.access_grants g
     where g.org_id = target_org and g.kind = 'program'
       and g.revoked_at is null and (g.expires_at is null or g.expires_at > now())
  ) then
    return query select 'has_program'::text, null::uuid, null::timestamptz;
    return;
  end if;

  -- History, not only open grants: a revoked or expired trial still used the workspace's one.
  if exists (
    select 1 from public.access_grants g where g.org_id = target_org and g.kind = 'program_trial'
  ) then
    return query select 'trial_used'::text, null::uuid, null::timestamptz;
    return;
  end if;

  insert into public.access_grants as g
    (org_id, kind, plan, teacher_cap, reason, granted_by, expires_at)
  values
    (target_org, 'program_trial', 'program', cap, clean_note, granter, now() + interval '30 days')
  returning g.id, g.expires_at into new_id, new_expiry;

  return query select 'granted'::text, new_id, new_expiry;
end;
$$;

revoke all on function public.grant_program_trial(text, text, integer, text, text)
  from public, anon, authenticated;
grant execute on function public.grant_program_trial(text, text, integer, text, text)
  to service_role;

-- ---------------------------------------------------------------------------
-- Contracts
-- ---------------------------------------------------------------------------

create or replace function public.grant_program(
  p_founder_email text,
  p_band text,
  p_teacher_cap integer,
  p_starts date,
  p_ends date,
  p_note text,
  p_contract_ref text,
  p_created_by text
) returns table (status text, grant_id uuid, expires_at timestamptz)
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  clean_note text := nullif(btrim(coalesce(p_note, '')), '');
  clean_ref text := nullif(btrim(coalesce(p_contract_ref, '')), '');
  granter text := 'program:' || left(coalesce(nullif(btrim(p_created_by), ''), 'owner'), 90);
  target_org uuid;
  cap integer := private.program_band_cap(p_band, p_teacher_cap);
  ends_at timestamptz;
  new_id uuid;
begin
  if clean_ref is null or length(clean_ref) > 200 then
    raise exception 'a contract needs a reference of 1 to 200 characters' using errcode = '22023';
  end if;
  if length(clean_note) > 500 then
    raise exception 'the note is over 500 characters' using errcode = '22023';
  end if;

  target_org := private.program_founder_org(p_founder_email);
  if target_org is null then
    return query select 'unknown_founder'::text, null::uuid, null::timestamptz;
    return;
  end if;
  if cap is null then
    return query select 'bad_band'::text, null::uuid, null::timestamptz;
    return;
  end if;
  ends_at := private.program_day_end(p_ends);
  if p_starts is null or p_ends is null or p_ends <= p_starts or ends_at <= now() then
    return query select 'bad_dates'::text, null::uuid, null::timestamptz;
    return;
  end if;

  perform 1 from public.orgs o where o.id = target_org for no key update;

  -- An expired contract nobody revoked still holds the one-open-grant-per-kind index. It grants
  -- nothing, so it is closed at its own end and the renewal takes its place.
  update public.access_grants g
     set revoked_at = least(g.expires_at, now())
   where g.org_id = target_org and g.kind = 'program'
     and g.revoked_at is null and g.expires_at is not null and g.expires_at <= now();

  if exists (
    select 1 from public.access_grants g
     where g.org_id = target_org and g.kind = 'program' and g.revoked_at is null
  ) then
    return query select 'has_program'::text, null::uuid, null::timestamptz;
    return;
  end if;

  -- The contract replaces an open trial.
  update public.access_grants g
     set revoked_at = now()
   where g.org_id = target_org and g.kind = 'program_trial' and g.revoked_at is null;

  insert into public.access_grants as g
    (org_id, kind, plan, teacher_cap, reason, granted_by, starts_on, expires_at, source_ref)
  values
    (target_org, 'program', 'program', cap, clean_note, granter, p_starts, ends_at, clean_ref)
  returning g.id into new_id;

  return query select 'granted'::text, new_id, ends_at;
end;
$$;

revoke all on function
  public.grant_program(text, text, integer, date, date, text, text, text)
  from public, anon, authenticated;
grant execute on function
  public.grant_program(text, text, integer, date, date, text, text, text) to service_role;

create or replace function public.extend_program(p_founder_email text, p_ends date)
returns table (status text, expires_at timestamptz)
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  target_org uuid := private.program_founder_org(p_founder_email);
  contract_id uuid;
  contract_starts date;
  ends_at timestamptz := private.program_day_end(p_ends);
begin
  if target_org is null then
    return query select 'unknown_founder'::text, null::timestamptz;
    return;
  end if;

  perform 1 from public.orgs o where o.id = target_org for no key update;

  -- The one unrevoked contract, expired or not: a lapsed contract can be extended in place.
  select g.id, g.starts_on into contract_id, contract_starts
    from public.access_grants g
   where g.org_id = target_org and g.kind = 'program' and g.revoked_at is null;
  if contract_id is null then
    return query select 'no_program'::text, null::timestamptz;
    return;
  end if;
  if p_ends is null or (contract_starts is not null and p_ends <= contract_starts)
     or ends_at <= now() then
    return query select 'bad_dates'::text, null::timestamptz;
    return;
  end if;

  update public.access_grants g set expires_at = ends_at where g.id = contract_id;
  return query select 'extended'::text, ends_at;
end;
$$;

revoke all on function public.extend_program(text, date) from public, anon, authenticated;
grant execute on function public.extend_program(text, date) to service_role;

-- ---------------------------------------------------------------------------
-- Revoking
-- ---------------------------------------------------------------------------

create or replace function public.revoke_program(p_founder_email text)
returns table (status text, grants_revoked integer)
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  target_org uuid := private.program_founder_org(p_founder_email);
  grant_count integer;
begin
  if target_org is null then
    return query select 'unknown_founder'::text, 0;
    return;
  end if;

  update public.access_grants g
     set revoked_at = now()
   where g.org_id = target_org
     and g.kind in ('program', 'program_trial')
     and g.revoked_at is null;
  get diagnostics grant_count = row_count;

  return query select 'revoked'::text, grant_count;
end;
$$;

revoke all on function public.revoke_program(text) from public, anon, authenticated;
grant execute on function public.revoke_program(text) to service_role;

-- ---------------------------------------------------------------------------
-- Listing
-- ---------------------------------------------------------------------------

create or replace function public.list_program_grants()
returns table (
  id uuid,
  org_id uuid,
  workspace_name text,
  founder_email text,
  kind text,
  teacher_cap integer,
  starts_on date,
  expires_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz,
  contract_ref text,
  note text,
  granted_by text,
  state text
)
language sql stable security definer set search_path = ''
as $$
  select g.id,
         g.org_id,
         o.name,
         u.email::text,
         g.kind,
         g.teacher_cap,
         g.starts_on,
         g.expires_at,
         g.revoked_at,
         g.created_at,
         g.source_ref,
         g.reason,
         g.granted_by,
         case
           when g.revoked_at is not null then 'revoked'
           when g.expires_at is not null and g.expires_at <= now() then 'expired'
           else 'active'
         end
    from public.access_grants g
    join public.orgs o on o.id = g.org_id
    left join auth.users u on u.id = o.founder_id
   where g.kind in ('program', 'program_trial')
   order by g.created_at desc, g.id;
$$;

revoke all on function public.list_program_grants() from public, anon, authenticated;
grant execute on function public.list_program_grants() to service_role;

-- ---------------------------------------------------------------------------
-- The founder's workspace, for the script's subscription check
-- ---------------------------------------------------------------------------

create or replace function public.program_workspace(p_founder_email text)
returns table (
  org_id uuid,
  workspace_name text,
  subscription_id text,
  subscription_status text,
  cancel_at_period_end boolean,
  livemode boolean,
  subscription_counts boolean
)
language sql stable security definer set search_path = ''
as $$
  select o.id,
         o.name,
         b.stripe_subscription_id,
         b.status,
         b.cancel_at_period_end,
         b.livemode,
         coalesce(
           b.status in ('trialing', 'active', 'past_due')
             and b.livemode = (select c.livemode from private.billing_config c where c.id),
           false)
    from public.orgs o
    left join public.workspace_billing b on b.org_id = o.id
   where o.id = private.program_founder_org(p_founder_email);
$$;

revoke all on function public.program_workspace(text) from public, anon, authenticated;
grant execute on function public.program_workspace(text) to service_role;
