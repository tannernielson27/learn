-- Cron idle (compute pass 2026-12): an idle scheduled tick costs nothing.
--
-- ---------------------------------------------------------------------------
-- 1. The reminder tick returns early when there is nothing to do
-- ---------------------------------------------------------------------------
--
-- pg_cron runs `private.call_reminder_route()` every 15 minutes (ADR 0007). Until now every tick
-- decrypted both Vault secrets and POSTed to `/api/cron/assignment-reminders`, and the route then
-- made four Supabase calls (`hit_rate_limit`, `expired_open_attempts`,
-- `enqueue_assignment_reminders`, `claim_assignment_reminders`) whether or not anything was due.
-- Per idle tick: 1 HTTP post, 2 Vault reads, 1 Vercel invocation and 4 Supabase calls. After this
-- migration: none of them.
--
-- `private.reminder_route_has_work()` asks, inside the database, whether the route could have any
-- work, and the tick posts only when it could. The guard is a superset of the route's real work:
-- each check mirrors one of the functions the route calls, uses the same predicate, and leans
-- towards "yes" wherever the function could act. It looks one minute ahead, because the route
-- reads the clock a few seconds after the tick: work due by then counts as work now. When it
-- answers yes the tick behaves exactly as before, so every reminder and every submit at close
-- still happens in the same tick as today. If the guard itself fails, the tick raises a warning
-- and posts anyway, as it would have before this migration.
-- What a reminder says, who gets one and when are untouched: no reminder function changes here.
--
-- The guard runs first, before the pg_net and Vault checks, so an idle tick answers 'idle' on any
-- project, configured or not. When there is work, the answers are as before: 'no_pg_net',
-- 'no_vault', 'not_configured' or 'queued'.
--
-- ---------------------------------------------------------------------------
-- 2. The rate-limit sweep runs hourly
-- ---------------------------------------------------------------------------
--
-- `private.hit_rate_limit` (20260925010000) never counts an expired row: its upsert resets a row
-- whose `expires_at <= now()` to a fresh window with `calls = 1`, and nothing else reads the table.
-- So a row that lingers past its window cannot count against anyone, and the sweep only bounds the
-- table's size. Every call of hit_rate_limit adds at most one row and removes up to 20 expired
-- ones, so ordinary traffic keeps it small on its own. The sweep moves from every 5 minutes to
-- once an hour (288 runs a day to 24), same job name, same command, same 5000-row bound.
--
-- ---------------------------------------------------------------------------
-- 3. pg_cron's run log is pruned daily
-- ---------------------------------------------------------------------------
--
-- Nothing pruned `cron.job_run_details`, which gains a row for every run of every job. A new
-- daily job deletes rows that finished more than 7 days ago. It is its own small function rather
-- than a step in an existing daily job (the email-log retention, the AI import sweep): each of
-- those does one thing and answers one count. Scheduled as ADR 0007 describes for jobs that need
-- no secret: the migration calls the scheduler, which answers 'no_pg_cron' where pg_cron is off.
-- Every reference to `cron` is dynamic SQL, so this file replays on a database without it.
--
-- Safe to replay on a fresh project: two new functions, three replaced ones (same signatures,
-- owners, security and grants), and two scheduler calls that do nothing without pg_cron.

-- ---------------------------------------------------------------------------
-- 1. The guard
-- ---------------------------------------------------------------------------

-- True when the reminder route could have work this tick, or within a minute of it. Each check
-- mirrors one function the route calls; keep them in step if one of those functions changes.
--
-- The look-ahead: the guard reads now() at the tick, but the route reads its own now() when its
-- request lands, a few seconds later. Work that comes due in between (an assignment that closes
-- on the quarter-hour, a retry due just after the tick) would otherwise wait a whole tick. So
-- every time comparison is widened by one minute (`ahead`) in the direction that answers yes,
-- and the guard stays a superset of what the route finds at any moment in [now(), ahead]. The
-- functions the route calls read now() themselves, so their predicates are inlined here, not
-- called.
create function private.reminder_route_has_work()
returns boolean
language sql stable security definer set search_path = ''
as $$
  with t as (select now() + interval '1 minute' as ahead)
  select
    -- Mirrors public.claim_assignment_reminders (20260924060000): a pending row it would claim
    -- (due, and not under a live lease), one its give-up step would mark (every try used, not
    -- under a live lease), or any pending row whose lease has expired.
    exists (
      select 1
        from private.email_outbox o, t
       where o.status = 'pending'
         and (
           ((o.claimed_until is null or o.claimed_until < t.ahead)
             and (o.next_attempt_at <= t.ahead or o.tries >= private.reminder_max_tries()))
           or o.claimed_until < t.ahead
         )
    )
    -- Mirrors public.expired_open_attempts (20260924030800), unnarrowed as the route's submit at
    -- close calls it: an open attempt whose window has closed or closes within the look-ahead.
    -- Its 2-second grace is left out, which only widens the check.
    or exists (
      select 1
        from public.assignment_attempts a
        join public.assignments s on s.id = a.assignment_id
        cross join t
       where a.submitted_at is null
         and s.closes_at < t.ahead
    )
    -- Mirrors public.enqueue_assignment_reminders (20260924060000): the rows its `owed` step
    -- selects that its insert would add because the outbox does not hold them yet (its
    -- `on conflict on constraint email_outbox_once`). The owed test inlines
    -- private.reminder_owed (20260924060000) with each now() bound widened over [now(), ahead]:
    -- a lower bound on a time stays at now(), an upper bound moves to ahead.
    or exists (
      select 1
        from public.assignments a
        join public.class_members m on m.class_id = a.class_id
        cross join (values ('opened'), ('closing_soon')) as k(kind)
        cross join t
       where a.opens_at <= t.ahead
         and a.closes_at > now()
         and not exists (
           select 1 from private.email_outbox o
            where o.assignment_id = a.id
              and o.student_id = m.profile_id
              and o.kind = k.kind
         )
         and private.is_current_member(a.class_id, m.profile_id)
         and case k.kind
           when 'opened' then a.opens_at > now() - interval '1 day'
           when 'closing_soon' then
             a.closes_at <= t.ahead + interval '24 hours'
             and a.opens_at <= a.closes_at - interval '24 hours'
             and a.created_at <= a.closes_at - interval '24 hours'
             and not exists (
               select 1 from public.assignment_attempts x
                where x.assignment_id = a.id
                  and x.student_id = m.profile_id
                  and x.submitted_at is not null
             )
           else false
         end
    )
  from t;
$$;

-- pg_cron runs it, through call_reminder_route, as its owner. Nobody else may call it.
revoke all on function private.reminder_route_has_work()
  from public, anon, authenticated, service_role;

-- As 20260924060000, with the guard first. Returns what it did rather than raising:
--   'idle'            nothing could be due; no secret was read and nothing was posted
--   'no_pg_net'       the pg_net extension is not enabled
--   'no_vault'        Vault is not available
--   'not_configured'  one of the two secrets is missing, or the URL is not http(s)
--   'queued'          the request was handed to pg_net (which sends it after this commits)
-- Nobody but the superuser (pg_cron runs jobs as the role that scheduled them) may call it.
create or replace function private.call_reminder_route() returns text
language plpgsql security definer set search_path = ''
as $$
declare
  target_url text;
  secret text;
  has_work boolean;
begin
  -- Fails open: if the guard raises, the tick posts as it did before this migration, when a
  -- failure in one of the route's steps (expired_open_attempts) did not stop the reminders.
  begin
    has_work := private.reminder_route_has_work();
  exception when others then
    raise warning 'reminder_route_has_work failed (%), posting anyway', sqlstate;
    has_work := true;
  end;
  if not coalesce(has_work, true) then
    return 'idle';
  end if;

  if not exists (select 1 from pg_catalog.pg_extension where extname = 'pg_net') then
    return 'no_pg_net';
  end if;
  if to_regclass('vault.decrypted_secrets') is null then
    return 'no_vault';
  end if;

  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 order by created_at desc limit 1'
    into target_url using 'learn_reminders_url';
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 order by created_at desc limit 1'
    into secret using 'learn_cron_secret';

  if target_url is null or target_url !~ '^https?://[^\s]+$'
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

revoke all on function private.call_reminder_route() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. The sweep, hourly
-- ---------------------------------------------------------------------------

-- As 20260925050000, with an hourly schedule. Security invoker, as before.
create or replace function private.schedule_rate_limit_sweep()
returns text
language plpgsql
set search_path = ''
as $$
declare
  job_name constant text := 'learn-rate-limit-sweep';
  job_schedule constant text := '11 * * * *';
  job_command constant text := 'select private.sweep_shared_rate_limits()';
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

revoke all on function private.schedule_rate_limit_sweep()
  from public, anon, authenticated, service_role;

-- Moves the existing job to hourly where pg_cron is on; elsewhere this answers 'no_pg_cron'.
select private.schedule_rate_limit_sweep();

-- ---------------------------------------------------------------------------
-- 3. Pruning pg_cron's run log
-- ---------------------------------------------------------------------------

-- Deletes the run-log rows that finished more than 7 days ago and answers how many. A run still
-- going (no end time) is kept. Answers 0 where pg_cron is off. pg_cron runs it as its owner
-- (postgres); nobody else may call it.
create function private.prune_cron_run_details()
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  removed integer;
begin
  if to_regclass('cron.job_run_details') is null then
    return 0;
  end if;
  execute 'delete from cron.job_run_details where end_time < now() - interval ''7 days''';
  get diagnostics removed = row_count;
  return removed;
end;
$$;

revoke all on function private.prune_cron_run_details()
  from public, anon, authenticated, service_role;

-- 'no_pg_cron', 'scheduled' or 'updated'. Idempotent; call it as postgres.
create function private.schedule_cron_run_prune()
returns text
language plpgsql
set search_path = ''
as $$
declare
  job_name constant text := 'learn-cron-run-prune';
  job_schedule constant text := '53 4 * * *';
  job_command constant text := 'select private.prune_cron_run_details()';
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

revoke all on function private.schedule_cron_run_prune()
  from public, anon, authenticated, service_role;

select private.schedule_cron_run_prune();
