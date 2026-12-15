-- Cron idle (20261215010000): an idle tick costs nothing, and due work still posts.
--
--   1. The guard, private.reminder_route_has_work(): shape and privileges.
--   2. An idle tick: the guard says no, and call_reminder_route() answers 'idle' before it looks
--      for pg_net, reads either Vault secret or posts.
--   3. Each kind of work the route does makes the tick go on: a reminder the claim would take, an
--      attempt the submit at close would record, and a reminder the enqueue would add. What the
--      route would not act on keeps the tick idle.
--   4. The rate-limit sweep is scheduled hourly.
--   5. The run-log prune deletes only rows that finished more than 7 days ago.
--
-- The stack has pg_net off, so a tick with work answers 'no_pg_net' (or 'no_vault',
-- 'not_configured' where those are on); anything but 'idle' means it went on to the post.
-- now() is fixed for the transaction, so "earlier" is made by moving timestamps with triggers off.
begin;
create extension if not exists pgtap with schema extensions;
select plan(36);

-- Start from no assignments and an empty outbox (rolled back at the end).
delete from public.assignments;
delete from private.email_outbox;

-- ---------------------------------------------------------------------------
-- Cast, as the superuser
-- ---------------------------------------------------------------------------

insert into auth.users (id, email, aud, role) values
  ('00000000-0000-0000-0000-00000c1d1ea1', 'idle-teacher@example.test', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-00000c1d1ed1', 'idle-ada@example.test', 'authenticated', 'authenticated');

select private.make_instructor('idle-teacher@example.test');
update public.profiles
   set org_id = (select org_id from public.profiles where id = '00000000-0000-0000-0000-00000c1d1ea1'),
       role = 'student'
 where id = '00000000-0000-0000-0000-00000c1d1ed1';

insert into public.classes (id, org_id, name)
  select '00000000-0000-0000-0000-00000c1d1ec1', org_id, 'NUR 410'
    from public.profiles where id = '00000000-0000-0000-0000-00000c1d1ea1';
insert into public.class_members (class_id, profile_id) values
  ('00000000-0000-0000-0000-00000c1d1ec1', '00000000-0000-0000-0000-00000c1d1ed1');

insert into public.item_banks (id, org_id, name)
  select '00000000-0000-0000-0000-00000c1d1ee0', org_id, 'Cardiac bank'
    from public.profiles where id = '00000000-0000-0000-0000-00000c1d1ea1';
insert into public.items (id, bank_id, org_id, type, cjmm_step, status, content, answer_key, scoring)
  select '00000000-0000-0000-0000-00000c1d1ef1', '00000000-0000-0000-0000-00000c1d1ee0', org_id,
         'multiple_choice', 1, 'published', '{}', '{"correctOptionId":"a"}', '{}'
    from public.profiles where id = '00000000-0000-0000-0000-00000c1d1ea1';

-- An assignment in the class, open from `opens_in` to `closes_in` (intervals from now).
create function pg_temp.assign(target uuid, opens_in interval, closes_in interval) returns void
language sql as $$
  insert into public.assignments (id, org_id, class_id, bank_id, title, opens_at, closes_at)
  select $1, p.org_id, '00000000-0000-0000-0000-00000c1d1ec1',
         '00000000-0000-0000-0000-00000c1d1ee0', 'Idle quiz',
         now() + $2, now() + $3
    from public.profiles p where p.id = '00000000-0000-0000-0000-00000c1d1ea1';
$$;

-- What the tick does: 'idle', or what it answered on its way to the post.
create function pg_temp.tick() returns text
language sql as $$ select private.call_reminder_route() $$;

-- ---------------------------------------------------------------------------
-- 1. The guard
-- ---------------------------------------------------------------------------

select has_function('private', 'reminder_route_has_work', array[]::text[], 'the guard exists');

select ok(
  (select p.prosecdef and p.proconfig @> array['search_path=""']
     from pg_proc p where p.oid = 'private.reminder_route_has_work()'::regprocedure),
  'the guard runs as its owner with an empty search_path'
);

select ok(
  not has_function_privilege('anon', 'private.reminder_route_has_work()', 'execute')
    and not has_function_privilege('authenticated', 'private.reminder_route_has_work()', 'execute')
    and not has_function_privilege('service_role', 'private.reminder_route_has_work()', 'execute'),
  'nobody but its owner can call the guard'
);

select ok(
  (select p.prosecdef and p.proconfig @> array['search_path=""']
     from pg_proc p where p.oid = 'private.call_reminder_route()'::regprocedure)
    and not has_function_privilege('service_role', 'private.call_reminder_route()', 'execute')
    and not has_function_privilege('authenticated', 'private.call_reminder_route()', 'execute')
    and not has_function_privilege('anon', 'private.call_reminder_route()', 'execute'),
  'the route caller keeps its definer rights, empty search_path and owner-only grant'
);

-- ---------------------------------------------------------------------------
-- 2. An idle tick
-- ---------------------------------------------------------------------------

select is(private.reminder_route_has_work(), false, 'with nothing due, the guard says no');
select is(pg_temp.tick(), 'idle', 'and the tick answers idle');

-- 'idle' rather than 'no_pg_net' shows it returned before the pg_net check; the source shows that
-- check, both Vault reads and the post all come after the guard.
select ok(
  (select position('reminder_route_has_work' in p.prosrc) > 0
      and position('reminder_route_has_work' in p.prosrc) < position('pg_net' in p.prosrc)
      and position('reminder_route_has_work' in p.prosrc) < position('vault.decrypted_secrets' in p.prosrc)
      and position('reminder_route_has_work' in p.prosrc) < position('net.http_post' in p.prosrc)
     from pg_proc p where p.oid = 'private.call_reminder_route()'::regprocedure),
  'an idle tick reads no Vault secret and posts nothing: the guard comes before all of it'
);

-- ---------------------------------------------------------------------------
-- 3a. The claim: a reminder it would take
-- ---------------------------------------------------------------------------

-- An assignment open for two days (nothing owed for it: it opened more than a day ago and closes
-- in more than a day), so only the outbox rows below decide.
select pg_temp.assign('00000000-0000-0000-0000-00000c1d1eb1', '-2 days', '3 days');
select is(private.reminder_route_has_work(), false, 'an assignment with nothing owed keeps it idle');

insert into private.email_outbox (id, assignment_id, student_id, kind, status, next_attempt_at)
values ('00000000-0000-0000-0000-00000c1d1e01', '00000000-0000-0000-0000-00000c1d1eb1',
        '00000000-0000-0000-0000-00000c1d1ed1', 'opened', 'pending', now());
select is(private.reminder_route_has_work(), true, 'a pending reminder that is due is work');
select isnt(pg_temp.tick(), 'idle', 'so the tick goes on to the post');

update private.email_outbox set next_attempt_at = now() + interval '10 minutes'
 where id = '00000000-0000-0000-0000-00000c1d1e01';
select is(private.reminder_route_has_work(), false, 'a retry that is not yet due is not');
select is(pg_temp.tick(), 'idle', 'and the tick stays idle');

update private.email_outbox
   set next_attempt_at = now() - interval '1 minute', claimed_until = now() + interval '4 minutes'
 where id = '00000000-0000-0000-0000-00000c1d1e01';
select is(private.reminder_route_has_work(), false,
  'a due reminder under a live lease is another run''s, and is not work');

update private.email_outbox
   set next_attempt_at = now() + interval '10 minutes', claimed_until = now() - interval '1 minute'
 where id = '00000000-0000-0000-0000-00000c1d1e01';
select is(private.reminder_route_has_work(), true, 'a pending reminder whose lease expired is work');
select isnt(pg_temp.tick(), 'idle', 'so the tick goes on to the post');

update private.email_outbox
   set claimed_until = null, tries = private.reminder_max_tries()
 where id = '00000000-0000-0000-0000-00000c1d1e01';
select is(private.reminder_route_has_work(), true,
  'a pending reminder that used every try is work: the claim gives up on it');

update private.email_outbox set status = 'sent', tries = 1, next_attempt_at = now()
 where id = '00000000-0000-0000-0000-00000c1d1e01';
select is(private.reminder_route_has_work(), false, 'a sent reminder is not work');
update private.email_outbox set status = 'failed'
 where id = '00000000-0000-0000-0000-00000c1d1e01';
select is(private.reminder_route_has_work(), false, 'nor is a given-up one');

delete from public.assignments;

-- ---------------------------------------------------------------------------
-- 3b. The submit at close: an attempt still open after its window
-- ---------------------------------------------------------------------------

-- Opened three days ago, closed an hour ago (moved with triggers off, as the insert refuses a
-- close in the past). Nothing is owed for a closed window.
select pg_temp.assign('00000000-0000-0000-0000-00000c1d1eb2', '-1 hour', '1 day');
set local session_replication_role = replica;
update public.assignments
   set opens_at = now() - interval '3 days', closes_at = now() - interval '1 hour',
       created_at = now() - interval '3 days'
 where id = '00000000-0000-0000-0000-00000c1d1eb2';
set local session_replication_role = origin;

insert into public.assignment_attempts (org_id, assignment_id, student_id, number, submitted_at, score, max_score)
  select a.org_id, a.id, '00000000-0000-0000-0000-00000c1d1ed1', 1, now(), 1, 1
    from public.assignments a where a.id = '00000000-0000-0000-0000-00000c1d1eb2';
select is(private.reminder_route_has_work(), false,
  'a closed assignment whose attempt was submitted is not work');

insert into public.assignment_attempts (org_id, assignment_id, student_id, number)
  select a.org_id, a.id, '00000000-0000-0000-0000-00000c1d1ed1', 2
    from public.assignments a where a.id = '00000000-0000-0000-0000-00000c1d1eb2';
select is(private.reminder_route_has_work(), true,
  'an attempt left open past the close is work: the submit at close records it');
select is(
  (select count(*)::int from public.expired_open_attempts(null, null, 50)),
  1,
  'the same attempt expired_open_attempts hands the route'
);
select isnt(pg_temp.tick(), 'idle', 'so the tick goes on to the post');

delete from public.assignments;

-- ---------------------------------------------------------------------------
-- 3c. The enqueue: a reminder it would add
-- ---------------------------------------------------------------------------

select pg_temp.assign('00000000-0000-0000-0000-00000c1d1eb3', '1 day', '3 days');
select is(private.reminder_route_has_work(), false, 'an assignment that opens tomorrow is not work');
delete from public.assignments;

select pg_temp.assign('00000000-0000-0000-0000-00000c1d1eb4', '-1 hour', '3 days');
select is(private.reminder_route_has_work(), true,
  'an assignment that just opened, with a member not yet told, is work');
select isnt(pg_temp.tick(), 'idle', 'so the tick goes on to the post');

set local role service_role;
select is(
  (select row(opened, closing_soon)::text from public.enqueue_assignment_reminders()),
  row(1, 0)::text,
  'which is the row the enqueue adds'
);
reset role;

-- Once the enqueued row is sent, the enqueue owes nothing more and the outbox holds nothing due.
update private.email_outbox set status = 'sent', sent_at = now();
select is(private.reminder_route_has_work(), false, 'once it has been sent, the tick is idle again');
set local role service_role;
select is(
  (select row(opened, closing_soon)::text from public.enqueue_assignment_reminders()),
  row(0, 0)::text,
  'and the enqueue agrees: it adds nothing'
);
reset role;

-- The member leaves the class with nothing sent: nothing is owed to someone not in it.
delete from private.email_outbox;
delete from public.class_members where profile_id = '00000000-0000-0000-0000-00000c1d1ed1';
select is(private.reminder_route_has_work(), false, 'nothing is owed to a student who left the class');

-- ---------------------------------------------------------------------------
-- 4. The rate-limit sweep, hourly
-- ---------------------------------------------------------------------------

create extension pg_cron with schema pg_catalog;

select is(private.schedule_rate_limit_sweep(), 'scheduled', 'with pg_cron, the sweep is scheduled');
select is(
  (select row(j.schedule, j.command, j.active)::text
     from cron.job j where j.jobname = 'learn-rate-limit-sweep'),
  row('11 * * * *', 'select private.sweep_shared_rate_limits()', true)::text,
  'it runs once an hour, with the same command, and is active'
);

-- ---------------------------------------------------------------------------
-- 5. Pruning the run log
-- ---------------------------------------------------------------------------

select ok(
  not has_function_privilege('anon', 'private.prune_cron_run_details()', 'execute')
    and not has_function_privilege('authenticated', 'private.prune_cron_run_details()', 'execute')
    and not has_function_privilege('service_role', 'private.prune_cron_run_details()', 'execute')
    and not has_function_privilege('service_role', 'private.schedule_cron_run_prune()', 'execute'),
  'nobody but its owner can prune the run log or schedule the prune'
);

select is(private.schedule_cron_run_prune(), 'scheduled', 'with pg_cron, the prune is scheduled');
select is(private.schedule_cron_run_prune(), 'updated', 'and scheduling again updates the same job');
select is(
  (select array_agg(row(j.schedule, j.command, j.active)::text)
     from cron.job j where j.jobname = 'learn-cron-run-prune'),
  array[row('53 4 * * *', 'select private.prune_cron_run_details()', true)::text],
  'one daily job runs the prune, and is active'
);

delete from cron.job_run_details;
insert into cron.job_run_details (jobid, command, status, start_time, end_time)
select 1, 'select 1', 'succeeded', now() - v.age - interval '1 second', now() - v.age
  from (values (interval '8 days'), (interval '30 days'), (interval '6 days'), (interval '1 hour'))
         as v(age);
insert into cron.job_run_details (jobid, command, status, start_time, end_time)
values (1, 'select 1', 'running', now() - interval '9 days', null);

do $$
begin
  execute (select command from cron.job where jobname = 'learn-cron-run-prune');
end;
$$;

select is(
  (select array_agg(coalesce(end_time, start_time) order by start_time)
     from cron.job_run_details),
  array[now() - interval '9 days', now() - interval '6 days', now() - interval '1 hour'],
  'the job removes only the runs that ended more than 7 days ago, and keeps one still going'
);

select * from finish();
rollback;
