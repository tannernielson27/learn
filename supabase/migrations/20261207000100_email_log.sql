-- An email log for every send, and the do-not-send list (#684, S18).
--
-- Owner decisions 2026-12-02: all app email leaves from the Resend mailer as
-- `LeaRN <noreply@learnursing.app>`; the log keeps the recipient's address for 180 days and then
-- blanks it; hard bounces and complaints go on a do-not-send list. The Resend webhook that fills
-- the list and moves a sent row on to delivered, bounced or complained is #685. This file builds
-- the tables, the refusal, and the functions both sides call.
--
-- ---------------------------------------------------------------------------
-- How a send is logged (src/lib/email/send.ts, `sendLoggedEmail`)
-- ---------------------------------------------------------------------------
--
--   1. `log_email_send` writes the row before anything is sent. If the address is on the
--      do-not-send list the row is written as `suppressed` and the app sends nothing; otherwise
--      it is `queued`. One statement, so the check and the row cannot disagree.
--   2. The app sends through Resend.
--   3. `record_email_send` moves the queued row to `sent` with Resend's id, or to `failed` with
--      the EmailError kind.
--   4. Later, the webhook (#685) calls `set_email_status` by Resend's id.
--
-- A row never names more than kind, address, account and actor: no subject, no body, no link.
--
-- ---------------------------------------------------------------------------
-- Who can reach it
-- ---------------------------------------------------------------------------
--
-- Both tables are in `private`, with RLS on, no policy and no grant to anyone, the service role
-- included. The server reaches them only through the security definer functions below, which are
-- in `public` (PostgREST exposes no other schema) and executable by `service_role` alone. Their
-- arguments are text, not the private enums, because the service role has no USAGE on `private`.
--
-- ---------------------------------------------------------------------------
-- Retention (docs/05 §7.8)
-- ---------------------------------------------------------------------------
--
-- `learn-email-log-retention`, daily at 04:41 UTC, blanks `recipient_email` on rows older than
-- 180 days. Pure SQL, no pg_net. Scheduled here where pg_cron is already on, and by
-- `select private.schedule_email_log_retention();` after it is enabled; idempotent, as
-- private.schedule_rate_limit_sweep() (20260925050000) is. Every reference to `cron` is dynamic
-- SQL, so the file applies on a database without it.
--
-- Safe to replay on a fresh project: two new types, two new tables, new functions, and one call
-- that answers 'no_pg_cron' where there is no pg_cron. Every object is created only if missing
-- (types, tables, indexes) or replaced (functions), so applying it twice changes nothing.

-- ---------------------------------------------------------------------------
-- Types
-- ---------------------------------------------------------------------------

do $$
begin
  if to_regtype('private.email_kind') is null then
    create type private.email_kind as enum (
      'sign_in', 'sign_in_code', 'reset', 'class_invite', 'welcome', 'workspace_invite',
      'reminder', 'access_granted', 'access_revoked', 'owner_invite', 'digest'
    );
  end if;
  if to_regtype('private.email_status') is null then
    create type private.email_status as enum (
      'queued', 'sent', 'delivered', 'delayed', 'bounced', 'complained', 'failed', 'suppressed'
    );
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- The log
-- ---------------------------------------------------------------------------

create table if not exists private.email_log (
  id uuid primary key default gen_random_uuid(),
  kind private.email_kind not null,
  -- Blanked after 180 days by the retention job. Never written to a server log.
  recipient_email text check (recipient_email is null or length(recipient_email) between 3 and 320),
  -- The account the email was for, when it was for one. Kept after the address is blanked.
  profile_id uuid references public.profiles (id) on delete set null,
  -- Whoever made it happen (the inviter, the teacher who granted access), when that was a person.
  -- No foreign key: the log outlives the account.
  caused_by uuid,
  resend_id text unique check (resend_id is null or length(resend_id) between 1 and 200),
  status private.email_status not null default 'queued',
  -- An EmailError kind or a webhook's bounce type, lower case. Never a provider message.
  error_kind text check (error_kind is null or error_kind ~ '^[a-z0-9_.-]{1,64}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists email_log_profile_created_idx
  on private.email_log (profile_id, created_at desc);
create index if not exists email_log_recipient_idx
  on private.email_log (lower(recipient_email));
-- What the retention job reads: rows that still hold an address, oldest first.
create index if not exists email_log_retention_idx
  on private.email_log (created_at) where recipient_email is not null;

revoke all on private.email_log from public, anon, authenticated, service_role;
alter table private.email_log enable row level security;

-- ---------------------------------------------------------------------------
-- The do-not-send list
-- ---------------------------------------------------------------------------

create table if not exists private.email_suppressions (
  -- Lower case and trimmed, so one address is one row however it was typed.
  email text primary key
    check (email = lower(btrim(email)) and length(email) between 3 and 320),
  reason text not null check (reason in ('bounced', 'complained', 'owner')),
  created_at timestamptz not null default now()
);

revoke all on private.email_suppressions from public, anon, authenticated, service_role;
alter table private.email_suppressions enable row level security;

-- ---------------------------------------------------------------------------
-- Functions the server calls (service_role only)
-- ---------------------------------------------------------------------------

-- Whether an address is on the do-not-send list. Case and surrounding spaces do not matter.
create or replace function public.is_email_suppressed(p_email text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from private.email_suppressions s
     where s.email = lower(btrim(coalesce(p_email, '')))
  );
$$;

revoke all on function public.is_email_suppressed(text) from public, anon, authenticated;
grant execute on function public.is_email_suppressed(text) to service_role;

-- Puts an address on the do-not-send list (the webhook, #685, and the owner page). True when it
-- was added, false when it was already there (the first reason is kept). Raises 22023 on a
-- reason outside the three or an address that is not one.
create or replace function public.add_email_suppression(p_email text, p_reason text)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  clean text := lower(btrim(coalesce(p_email, '')));
begin
  if coalesce(p_reason, '') not in ('bounced', 'complained', 'owner') then
    raise exception 'unknown suppression reason' using errcode = '22023';
  end if;
  if clean !~ '^[^@\s]+@[^@\s]+$' or length(clean) > 320 then
    raise exception 'not an email address' using errcode = '22023';
  end if;
  insert into private.email_suppressions (email, reason) values (clean, p_reason)
  on conflict (email) do nothing;
  return found;
end;
$$;

revoke all on function public.add_email_suppression(text, text) from public, anon, authenticated;
grant execute on function public.add_email_suppression(text, text) to service_role;

-- Writes the row for one send, before it is sent, and says whether to send it:
--   status 'queued'      send it, then call record_email_send with the outcome
--   status 'suppressed'  the address is on the do-not-send list; send nothing
-- Raises 22023 on an unknown kind or a missing address.
create or replace function public.log_email_send(
  p_kind text,
  p_recipient_email text,
  p_profile_id uuid default null,
  p_caused_by uuid default null
)
returns table (id uuid, status text)
language plpgsql security definer set search_path = ''
as $$
declare
  kind_value private.email_kind;
  recipient text := btrim(coalesce(p_recipient_email, ''));
  new_status private.email_status;
  new_id uuid;
begin
  if p_kind is null or not (p_kind = any (enum_range(null::private.email_kind)::text[])) then
    raise exception 'unknown email kind' using errcode = '22023';
  end if;
  kind_value := p_kind::private.email_kind;
  if length(recipient) < 3 or length(recipient) > 320 then
    raise exception 'no recipient' using errcode = '22023';
  end if;

  new_status := case when public.is_email_suppressed(recipient) then 'suppressed' else 'queued' end;

  insert into private.email_log as l (kind, recipient_email, profile_id, caused_by, status)
  values (
    kind_value,
    recipient,
    -- An account that is gone already is not an error: the row just names nobody.
    (select p.id from public.profiles p where p.id = p_profile_id),
    p_caused_by,
    new_status
  )
  returning l.id into new_id;

  return query select new_id, new_status::text;
end;
$$;

revoke all on function public.log_email_send(text, text, uuid, uuid) from public, anon, authenticated;
grant execute on function public.log_email_send(text, text, uuid, uuid) to service_role;

-- The outcome of a queued send: Resend's id means 'sent'; otherwise 'failed' with the EmailError
-- kind (anything not lower-case snake is stored as 'unknown'). Only a queued row changes, so a
-- late or repeated call does nothing. Answers 'sent', 'failed' or 'not_found'.
--
-- A retried send with the same idempotency key (a reminder the outbox tries again) gets back the
-- id Resend gave the first time, and Resend sends nothing. The earlier row keeps that id and
-- follows its delivery; this row is 'sent' with no id and error_kind 'repeat'.
create or replace function public.record_email_send(
  p_id uuid,
  p_resend_id text default null,
  p_error_kind text default null
)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  provider_id text := nullif(left(btrim(coalesce(p_resend_id, '')), 200), '');
  repeat boolean;
  outcome text;
begin
  repeat := provider_id is not null and exists (
    select 1 from private.email_log o where o.resend_id = provider_id and o.id <> p_id
  );

  update private.email_log l
     set status = case when provider_id is not null then 'sent' else 'failed' end::private.email_status,
         resend_id = case when repeat then null else provider_id end,
         error_kind = case
           when repeat then 'repeat'
           when provider_id is not null then null
           when coalesce(p_error_kind, '') ~ '^[a-z0-9_.-]{1,64}$' then p_error_kind
           else 'unknown'
         end,
         updated_at = now()
   where l.id = p_id and l.status = 'queued'
  returning l.status::text into outcome;
  return coalesce(outcome, 'not_found');
end;
$$;

revoke all on function public.record_email_send(uuid, text, text) from public, anon, authenticated;
grant execute on function public.record_email_send(uuid, text, text) to service_role;

-- How far along a status is. A row only ever moves to a higher rank:
--   0 queued   1 sent   2 delayed   3 delivered   4 bounced, complained, failed (final)
-- 'delivered' is final for everything but a later bounce or complaint, which always come after
-- delivery; 'bounced', 'complained' and 'failed' never change. 'suppressed' is never reached here.
create or replace function private.email_status_rank(s private.email_status)
returns smallint
language sql immutable set search_path = ''
as $$
  select case s
    when 'queued' then 0
    when 'sent' then 1
    when 'delayed' then 2
    when 'delivered' then 3
    when 'bounced' then 4
    when 'complained' then 4
    when 'failed' then 4
    else 9
  end::smallint;
$$;

revoke all on function private.email_status_rank(private.email_status)
  from public, anon, authenticated, service_role;

-- What the Resend webhook (#685) calls, by Resend's id. Answers:
--   'updated'    the row moved forward
--   'unchanged'  it already had this status or a later one (a repeat or an out-of-order event)
--   'not_found'  no row has this Resend id
-- Raises 22023 on a status the webhook may not set ('queued', 'suppressed' or unknown).
create or replace function public.set_email_status(
  p_resend_id text,
  p_status text,
  p_error_kind text default null
)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  target private.email_status;
  current_status private.email_status;
begin
  if p_status is null
     or p_status not in ('sent', 'delivered', 'delayed', 'bounced', 'complained', 'failed') then
    raise exception 'not a webhook status' using errcode = '22023';
  end if;
  target := p_status::private.email_status;

  select l.status into current_status
    from private.email_log l
   where l.resend_id = p_resend_id
     for update;
  if not found then
    return 'not_found';
  end if;

  if current_status = 'suppressed'
     or private.email_status_rank(current_status) >= 4
     or private.email_status_rank(target) <= private.email_status_rank(current_status) then
    return 'unchanged';
  end if;

  update private.email_log l
     set status = target,
         error_kind = case
           when coalesce(p_error_kind, '') ~ '^[a-z0-9_.-]{1,64}$' then p_error_kind
           else l.error_kind
         end,
         updated_at = now()
   where l.resend_id = p_resend_id;
  return 'updated';
end;
$$;

revoke all on function public.set_email_status(text, text, text) from public, anon, authenticated;
grant execute on function public.set_email_status(text, text, text) to service_role;

-- ---------------------------------------------------------------------------
-- Retention: blank the address after 180 days
-- ---------------------------------------------------------------------------

-- Blanks recipient_email on every row older than 180 days and answers how many it blanked. The
-- row, its kind, status, account and Resend id stay. pg_cron runs it as its owner (postgres);
-- nobody else may call it.
create or replace function private.blank_old_email_recipients()
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  blanked integer;
begin
  update private.email_log l
     set recipient_email = null, updated_at = now()
   where l.recipient_email is not null
     and l.created_at < now() - interval '180 days';
  get diagnostics blanked = row_count;
  return blanked;
end;
$$;

revoke all on function private.blank_old_email_recipients()
  from public, anon, authenticated, service_role;

-- 'no_pg_cron', 'scheduled' or 'updated'. Idempotent; call it as postgres.
create or replace function private.schedule_email_log_retention()
returns text
language plpgsql
set search_path = ''
as $$
declare
  job_name constant text := 'learn-email-log-retention';
  job_schedule constant text := '41 4 * * *';
  job_command constant text := 'select private.blank_old_email_recipients()';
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

revoke all on function private.schedule_email_log_retention()
  from public, anon, authenticated, service_role;

select private.schedule_email_log_retention();
