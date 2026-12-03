-- The email log and the do-not-send list (#684): private.email_log, private.email_suppressions
-- and the service-role functions over them.
begin;
create extension if not exists pgtap with schema extensions;
select plan(40);

-- ---------------------------------------------------------------------------
-- Shape and privileges
-- ---------------------------------------------------------------------------

select has_table('private', 'email_log', 'the email log exists');
select has_table('private', 'email_suppressions', 'the do-not-send list exists');

select ok(
  (select relrowsecurity from pg_class where oid = 'private.email_log'::regclass)
    and (select relrowsecurity from pg_class where oid = 'private.email_suppressions'::regclass),
  'both tables have row level security on'
);

select ok(
  not exists (
    select 1
      from (values ('private.email_log'), ('private.email_suppressions')) as t(name)
     cross join (values ('anon'), ('authenticated'), ('service_role')) as r(role)
     cross join (values ('select'), ('insert'), ('update'), ('delete')) as p(priv)
     where has_table_privilege(r.role, t.name, p.priv)
  ),
  'neither anon, authenticated nor service_role can read or write either table directly'
);

select is(
  (select array_agg(e.enumlabel::text order by e.enumsortorder)
     from pg_enum e where e.enumtypid = 'private.email_kind'::regtype),
  array['sign_in', 'sign_in_code', 'reset', 'class_invite', 'welcome', 'workspace_invite',
        'reminder', 'access_granted', 'access_revoked', 'owner_invite', 'digest',
        -- #708 (20261208000400_account_deletion) adds the three account deletion notices.
        'account_deletion_requested', 'account_deletion_reminder', 'account_deleted'],
  'private.email_kind has the fourteen kinds'
);

select is(
  (select array_agg(e.enumlabel::text order by e.enumsortorder)
     from pg_enum e where e.enumtypid = 'private.email_status'::regtype),
  array['queued', 'sent', 'delivered', 'delayed', 'bounced', 'complained', 'failed', 'suppressed'],
  'private.email_status has the eight statuses'
);

select ok(
  (select confdeltype = 'n'
     from pg_constraint
    where conrelid = 'private.email_log'::regclass
      and contype = 'f'
      and confrelid = 'public.profiles'::regclass),
  'profile_id references profiles on delete set null'
);

select ok(
  exists (
    select 1 from pg_indexes
     where schemaname = 'private' and tablename = 'email_log'
       and indexdef like '%(profile_id, created_at DESC)%'
  ) and exists (
    select 1 from pg_indexes
     where schemaname = 'private' and tablename = 'email_log'
       and indexdef like '%lower(recipient_email)%'
  ),
  'the log is indexed by account and time, and by lower-cased recipient'
);

-- Every function the server calls: service_role only.
select ok(
  not exists (
    select 1
      from (values ('public.log_email_send(text, text, uuid, uuid)'),
                   ('public.record_email_send(uuid, text, text)'),
                   ('public.set_email_status(text, text, text)'),
                   ('public.is_email_suppressed(text)'),
                   ('public.add_email_suppression(text, text)')) as f(sig)
     cross join (values ('anon'), ('authenticated')) as r(role)
     where has_function_privilege(r.role, f.sig, 'execute')
  ),
  'anon and authenticated cannot execute any email log function'
);

select ok(
  (select bool_and(has_function_privilege('service_role', f.sig, 'execute'))
     from (values ('public.log_email_send(text, text, uuid, uuid)'),
                  ('public.record_email_send(uuid, text, text)'),
                  ('public.set_email_status(text, text, text)'),
                  ('public.is_email_suppressed(text)'),
                  ('public.add_email_suppression(text, text)')) as f(sig)),
  'service_role can execute every email log function'
);

select ok(
  (select bool_and(p.prosecdef) from pg_proc p
    where p.oid in ('public.log_email_send(text, text, uuid, uuid)'::regprocedure,
                    'public.record_email_send(uuid, text, text)'::regprocedure,
                    'public.set_email_status(text, text, text)'::regprocedure,
                    'public.is_email_suppressed(text)'::regprocedure,
                    'public.add_email_suppression(text, text)'::regprocedure)),
  'every email log function is security definer'
);

select ok(
  not has_function_privilege('service_role', 'private.blank_old_email_recipients()', 'execute')
    and not has_function_privilege('authenticated', 'private.blank_old_email_recipients()', 'execute')
    and not has_function_privilege('service_role', 'private.schedule_email_log_retention()', 'execute'),
  'nobody but the owner can run the retention job or its scheduler'
);

-- As the real roles, not just the catalog.
set local role authenticated;
select throws_ok(
  $$ select * from public.log_email_send('welcome', 'pgtap@example.test') $$,
  '42501', null, 'a signed-in user is refused at log_email_send'
);
select throws_ok(
  $$ select public.set_email_status('re_pgtap', 'delivered') $$,
  '42501', null, 'a signed-in user is refused at set_email_status'
);
reset role;

set local role anon;
select throws_ok(
  $$ select public.is_email_suppressed('pgtap@example.test') $$,
  '42501', null, 'a signed-out visitor is refused at is_email_suppressed'
);
reset role;

-- ---------------------------------------------------------------------------
-- Logging a send
-- ---------------------------------------------------------------------------

set local role service_role;

create temporary table pgtap_ids (name text primary key, id uuid) on commit drop;

insert into pgtap_ids
select 'first', l.id from public.log_email_send('welcome', 'First@Example.test') l;

select is(
  (select status from public.log_email_send('reminder', 'second@example.test')),
  'queued',
  'an address not on the list is logged as queued'
);

select throws_ok(
  $$ select * from public.log_email_send('not_a_kind', 'x@example.test') $$,
  '22023', null, 'an unknown kind is refused'
);

select throws_ok(
  $$ select * from public.log_email_send('welcome', '  ') $$,
  '22023', null, 'a blank recipient is refused'
);

select is(
  public.record_email_send((select id from pgtap_ids where name = 'first'), 're_pgtap_1'),
  'sent',
  'recording Resend''s id marks the row sent'
);

select is(
  public.record_email_send((select id from pgtap_ids where name = 'first'), 're_pgtap_other'),
  'not_found',
  'recording again does nothing: only a queued row changes'
);

insert into pgtap_ids
select 'failing', l.id from public.log_email_send('workspace_invite', 'fail@example.test') l;

select is(
  public.record_email_send((select id from pgtap_ids where name = 'failing'), null, 'rate_limited'),
  'failed',
  'a send with no Resend id is recorded as failed'
);

insert into pgtap_ids
select 'repeat', l.id from public.log_email_send('welcome', 'first@example.test') l;

select is(
  public.record_email_send((select id from pgtap_ids where name = 'repeat'), 're_pgtap_1'),
  'sent',
  'a repeat of an idempotency key Resend already answered is recorded, not refused'
);

reset role;

select results_eq(
  $$ select status::text, resend_id, error_kind from private.email_log
      where id in (select id from pgtap_ids) order by resend_id nulls last, error_kind $$,
  $$ values ('sent', 're_pgtap_1', null::text),
            ('failed', null, 'rate_limited'),
            ('sent', null, 'repeat') $$,
  'the rows hold sent with the id, failed with the kind, and the repeat without the id'
);

-- ---------------------------------------------------------------------------
-- The webhook's status: forward only, idempotent
-- ---------------------------------------------------------------------------

set local role service_role;

select is(public.set_email_status('re_pgtap_1', 'delayed'), 'updated', 'sent moves on to delayed');
select is(public.set_email_status('re_pgtap_1', 'delivered'), 'updated', 'delayed moves on to delivered');
select is(public.set_email_status('re_pgtap_1', 'delivered'), 'unchanged', 'a repeated delivered event changes nothing');
select is(public.set_email_status('re_pgtap_1', 'delayed'), 'unchanged', 'a late delayed event never moves delivered back');
select is(public.set_email_status('re_pgtap_1', 'sent'), 'unchanged', 'a late sent event never moves delivered back');
select is(public.set_email_status('re_pgtap_1', 'complained', 'abuse'), 'updated', 'a complaint after delivery is recorded');
select is(public.set_email_status('re_pgtap_1', 'delivered'), 'unchanged', 'a complained row never changes again');
select is(public.set_email_status('re_pgtap_unknown', 'delivered'), 'not_found', 'an unknown Resend id is not_found');
select throws_ok(
  $$ select public.set_email_status('re_pgtap_1', 'queued') $$,
  '22023', null, 'the webhook cannot set queued'
);

reset role;

select is(
  (select status::text || ':' || error_kind from private.email_log where resend_id = 're_pgtap_1'),
  'complained:abuse',
  'the row ends complained, with the kind the webhook gave'
);

-- ---------------------------------------------------------------------------
-- The do-not-send list
-- ---------------------------------------------------------------------------

set local role service_role;

select ok(public.add_email_suppression('  Bounce@Example.TEST ', 'bounced'), 'an address is added to the list');
select ok(not public.add_email_suppression('bounce@example.test', 'owner'), 'adding it again is a no-op');

select ok(
  public.is_email_suppressed('BOUNCE@example.test') and not public.is_email_suppressed('ok@example.test'),
  'the check ignores case and is false for an address not on the list'
);

select is(
  (select status from public.log_email_send('reminder', 'bounce@EXAMPLE.test')),
  'suppressed',
  'a send to a suppressed address is logged as suppressed'
);

reset role;

-- ---------------------------------------------------------------------------
-- Retention
-- ---------------------------------------------------------------------------

update private.email_log set created_at = now() - interval '181 days'
 where id = (select id from pgtap_ids where name = 'failing');

select ok(private.blank_old_email_recipients() = 1, 'the retention job blanks the one address older than 180 days');

select ok(
  (select recipient_email is null and status = 'failed' and kind = 'workspace_invite'
     from private.email_log where id = (select id from pgtap_ids where name = 'failing'))
    and (select recipient_email = 'first@example.test'
           from private.email_log where id = (select id from pgtap_ids where name = 'repeat')),
  'the old row stays without its address, and a newer row keeps its address'
);

-- `cron` exists only where pg_cron is on, so the job is read through dynamic SQL.
create function pg_temp.retention_job() returns text language plpgsql as $$
declare
  answer text;
  jobs bigint;
begin
  answer := private.schedule_email_log_retention();
  if answer = 'no_pg_cron' then
    return answer;
  end if;
  execute $q$ select count(*) from cron.job
               where jobname = 'learn-email-log-retention' and schedule = '41 4 * * *'
                 and command = 'select private.blank_old_email_recipients()' and active $q$
    into jobs;
  return answer || ':' || jobs;
end;
$$;

select ok(
  pg_temp.retention_job() in ('no_pg_cron', 'scheduled:1', 'updated:1'),
  'the daily retention job is scheduled once where pg_cron is on, and answers no_pg_cron elsewhere'
);

select * from finish();
rollback;
