-- Reminders before access ends (#665, milestone S17: Plans, ADR 0020). Owner decisions
-- 2026-12-02: warn before access ends; students never see anything about payment; the owner's
-- sales and support inbox is support@learnursing.app; billing enforcement stays off.
--
-- Once a day pg_cron calls the app's `POST /api/cron/access-reminders` through pg_net with the
-- shared secret, the way it calls the assignment reminders (20260924060000, ADR 0007). The route
-- asks `due_access_reminders` what is owed, sends each email through the app's Mailer, and records
-- each one with `record_access_reminder` only after the provider accepted it. The database decides
-- who is owed which email, and remembers what went out.
--
-- ---------------------------------------------------------------------------
-- What is owed
-- ---------------------------------------------------------------------------
--
-- Counted in Mountain calendar days from today to the grant's last day (the day of the instant
-- before `expires_at`, so a contract "through 31 August" that ends at the start of 1 September
-- counts to 31 August), for unrevoked grants that have not ended yet:
--
--   semester, program_trial   'founder_7d'   2 to 7 days left        to the workspace's founder
--                             'founder_1d'   today or tomorrow       to the workspace's founder
--   program                   'founder_30d'  30 days or fewer        to the workspace's founder
--                             'owner_60d'    31 to 60 days           to support@learnursing.app
--                             'owner_30d'    30 days or fewer        to support@learnursing.app
--
-- Only the nearer of two windows is owed at once: a trial made with a day left is sent
-- 'founder_1d', never 'founder_7d' as well. A founder reminder is not owed when the workspace has
-- no founder with an address, when another unrevoked grant in the workspace lasts longer (a
-- contract that replaced a pass), or when the workspace has a subscription that counts
-- (trialing, active or past_due in this database's Stripe mode, as org_has_access counts it):
-- there is nothing for the founder to do. The owner's reminders go regardless.
--
-- `private.access_reminders_sent` holds one row per grant and reminder, with the end it was
-- about. A reminder is owed again only when that end has moved (`extend_program`), and recording
-- it again replaces the row, so the unique pair still holds.
--
-- ---------------------------------------------------------------------------
-- The contract
-- ---------------------------------------------------------------------------
--
-- public.due_access_reminders()                                              SERVICE ROLE ONLY
--   returns table (grant_id uuid, reminder text, grant_kind text, ends_at timestamptz,
--                  founder_email text, workspace_name text, contract_ref text)
--   Every reminder owed now, soonest end first. `founder_email` is null only on an owner
--   reminder for a workspace with no founder. `contract_ref` is the contract's reference on an
--   owner reminder and null on every founder one.
--
-- public.record_access_reminder(p_grant_id uuid, p_reminder text, p_ends_at timestamptz,
--                               p_message_id text default null) returns boolean
--                                                                            SERVICE ROLE ONLY
--   true when it recorded the reminder (or moved it to a new end); false when it was already
--   recorded for that end. Raises 22023 for a reminder that is not one of the five, or a grant
--   that does not exist.
--
-- private.call_access_reminders_route()                                      OWNER ONLY
--   What pg_cron runs. POSTs to Vault's `learn_access_reminders_url` with `learn_cron_secret`,
--   both read at run time; answers 'no_pg_net', 'no_vault', 'not_configured' or 'queued', as
--   `private.call_reminder_route()` does, and never raises.
--
-- private.schedule_access_reminders()                                        OWNER ONLY
--   Schedules `learn-access-reminders` daily at 15:05 UTC: 08:05 in Denver in winter (MST),
--   09:05 in summer (MDT), so the email is there when the day starts. 'scheduled', 'updated' (the
--   job existed: its schedule and command are reset and it is switched back on) or 'no_pg_cron'.
--   This migration calls it once, so a project where pg_cron is on gets the job now; anywhere
--   else (a fresh replay, the local stack, CI) it answers 'no_pg_cron' and nothing happens. Until
--   the owner stores the URL in Vault (docs/05 §7.8) each run answers 'not_configured' and sends
--   nothing.
--
-- Safe to replay: the table and its constraint only if missing, every function `create or
-- replace` with its grants restated, and a scheduling call that updates the one job in place.
-- Depends on 20260924060000 (the pattern), 20261027000000 (access grants, workspace billing),
-- 20261011000000 (founder_id) and 20261203000100 (the plan kinds). No merged migration is edited.

-- ---------------------------------------------------------------------------
-- What went out
-- ---------------------------------------------------------------------------

create table if not exists private.access_reminders_sent (
  grant_id uuid not null references public.access_grants (id) on delete cascade,
  reminder text not null,
  -- The grant's expires_at when the reminder went out: a later end is owed again.
  ends_at timestamptz not null,
  -- The provider's id for the sent message, for tracing a complaint.
  provider_id text,
  sent_at timestamptz not null default now(),
  constraint access_reminders_sent_reminder_check check (reminder in (
    'founder_7d', 'founder_1d', 'founder_30d', 'owner_60d', 'owner_30d')),
  constraint access_reminders_sent_provider_id_check
    check (provider_id is null or length(provider_id) <= 200)
);

do $$
begin
  if not exists (select 1 from pg_catalog.pg_constraint
                  where conname = 'access_reminders_sent_once'
                    and conrelid = 'private.access_reminders_sent'::regclass) then
    alter table private.access_reminders_sent
      add constraint access_reminders_sent_once unique (grant_id, reminder);
  end if;
end;
$$;

revoke all on private.access_reminders_sent from public, anon, authenticated, service_role;
-- No policies: only the definer functions below read or write it, and RLS stays on as the second
-- layer every private table here has, in case a later grant forgets it.
alter table private.access_reminders_sent enable row level security;

comment on table private.access_reminders_sent is
  'One row per access grant and reminder email sent before it ends (#665): founder_7d, '
  'founder_1d, founder_30d, owner_60d, owner_30d, with the end it was about. Written by '
  'public.record_access_reminder only.';

-- ---------------------------------------------------------------------------
-- What is owed now
-- ---------------------------------------------------------------------------

create or replace function public.due_access_reminders()
returns table (
  grant_id uuid,
  reminder text,
  grant_kind text,
  ends_at timestamptz,
  founder_email text,
  workspace_name text,
  contract_ref text
)
language sql stable security definer set search_path = ''
as $$
  with open_grant as (
    select g.id, g.org_id, g.kind, g.expires_at, g.source_ref,
           ((g.expires_at - interval '1 microsecond') at time zone 'America/Denver')::date
             - (now() at time zone 'America/Denver')::date as days_left
      from public.access_grants g
     where g.kind in ('semester', 'program_trial', 'program')
       and g.revoked_at is null
       and g.expires_at is not null
       and g.expires_at > now()
  ),
  owed as (
    select o.*, r.reminder
      from open_grant o
     cross join lateral (
       select 'founder_1d' as reminder
        where o.kind in ('semester', 'program_trial') and o.days_left <= 1
       union all
       select 'founder_7d'
        where o.kind in ('semester', 'program_trial') and o.days_left between 2 and 7
       union all
       select 'founder_30d' where o.kind = 'program' and o.days_left <= 30
       union all
       select 'owner_30d' where o.kind = 'program' and o.days_left <= 30
       union all
       select 'owner_60d' where o.kind = 'program' and o.days_left between 31 and 60
     ) r
  )
  select w.id, w.reminder, w.kind, w.expires_at,
         u.email::text, org.name, case when w.reminder like 'owner_%' then w.source_ref end
    from owed w
    join public.orgs org on org.id = w.org_id
    left join auth.users u on u.id = org.founder_id
   where not exists (
           select 1 from private.access_reminders_sent s
            where s.grant_id = w.id and s.reminder = w.reminder and s.ends_at = w.expires_at)
     and (
       w.reminder like 'owner_%'
       or (
         u.email is not null
         -- Another grant outlasts this one: nothing ends for the founder.
         and not exists (
           select 1 from public.access_grants other
            where other.org_id = w.org_id
              and other.id <> w.id
              and other.revoked_at is null
              and (other.expires_at is null or other.expires_at > w.expires_at))
         -- A subscription that counts: nothing for the founder to do.
         and not exists (
           select 1 from public.workspace_billing b
             join private.billing_config c on c.livemode = b.livemode
            where b.org_id = w.org_id
              and b.status in ('trialing', 'active', 'past_due'))
       )
     )
   order by w.expires_at, w.id, w.reminder;
$$;

revoke all on function public.due_access_reminders() from public, anon, authenticated;
grant execute on function public.due_access_reminders() to service_role;

comment on function public.due_access_reminders() is
  'The access reminders owed now (#665): semester and program_trial grants 7 days and 1 day '
  'before their last day, program grants 30 days before for the founder and 60 and 30 days '
  'before for the owner. Service role only; the cron route sends them.';

-- ---------------------------------------------------------------------------
-- Recording one
-- ---------------------------------------------------------------------------

create or replace function public.record_access_reminder(
  p_grant_id uuid,
  p_reminder text,
  p_ends_at timestamptz,
  p_message_id text default null
)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  changed integer;
begin
  if p_reminder is null or p_reminder not in (
       'founder_7d', 'founder_1d', 'founder_30d', 'owner_60d', 'owner_30d') then
    raise exception 'unknown access reminder' using errcode = '22023';
  end if;
  if p_ends_at is null
     or not exists (select 1 from public.access_grants g where g.id = p_grant_id) then
    raise exception 'no such access grant' using errcode = '22023';
  end if;

  insert into private.access_reminders_sent as s (grant_id, reminder, ends_at, provider_id)
  values (p_grant_id, p_reminder, p_ends_at, left(p_message_id, 200))
  on conflict on constraint access_reminders_sent_once do update
     set ends_at = excluded.ends_at, provider_id = excluded.provider_id, sent_at = now()
   where s.ends_at is distinct from excluded.ends_at;
  get diagnostics changed = row_count;
  return changed > 0;
end;
$$;

revoke all on function public.record_access_reminder(uuid, text, timestamptz, text)
  from public, anon, authenticated;
grant execute on function public.record_access_reminder(uuid, text, timestamptz, text)
  to service_role;

-- ---------------------------------------------------------------------------
-- What pg_cron runs
-- ---------------------------------------------------------------------------

-- As private.call_reminder_route(), with its own URL: `learn_access_reminders_url` (the
-- deployment's full URL of /api/cron/access-reminders) and the same `learn_cron_secret`. Every
-- reference to `net` and `vault` is dynamic SQL, so this file replays on a database without them.
create or replace function private.call_access_reminders_route() returns text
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
    into target_url using 'learn_access_reminders_url';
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

revoke all on function private.call_access_reminders_route()
  from public, anon, authenticated, service_role;

-- Security invoker on purpose, as private.schedule_rate_limit_sweep(): it grants nobody the use
-- of pg_cron. Call it as `postgres` every time (pg_cron shows each role only its own jobs).
create or replace function private.schedule_access_reminders()
returns text
language plpgsql
set search_path = ''
as $$
declare
  job_name constant text := 'learn-access-reminders';
  -- 08:05 MST / 09:05 MDT. pg_cron on Supabase reads schedules in UTC.
  job_schedule constant text := '5 15 * * *';
  job_command constant text := 'select private.call_access_reminders_route()';
  existing bigint;
begin
  if not exists (select 1 from pg_catalog.pg_extension where extname = 'pg_cron') then
    return 'no_pg_cron';
  end if;

  -- Serialises two callers racing here, so neither schedules a second job.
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

revoke all on function private.schedule_access_reminders()
  from public, anon, authenticated, service_role;

-- Schedules it now where pg_cron is already on; elsewhere this answers 'no_pg_cron'.
select private.schedule_access_reminders();
