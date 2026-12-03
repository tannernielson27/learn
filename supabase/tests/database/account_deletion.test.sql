-- Delete your account after 14 days (#708): public.account_deletions and its RLS, the preview,
-- request_account_deletion and cancel_account_deletion for auth.uid() only, the lock on
-- is_author and current_org_id, the last-teacher, founder and subscription rules, and the daily
-- job (private.run_account_deletions): it deletes only rows past their day, queues the 2-day
-- reminder, hands a founder's workspace and sessions over, closes a last teacher's workspace,
-- keeps a student's live answers under no name, hashes their email log addresses, and is
-- idempotent.
--
-- Replaying the migration is checked outside this file (it is applied twice in a row, then this
-- file runs).
begin;
create extension if not exists pgtap with schema extensions;
select plan(60);

create function pg_temp.act_as(account uuid) returns void
language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', account, 'role', 'authenticated', 'session_id',
                      '00000000-0000-0000-0000-00000708aaaa')::text, true);
$$;

create function pg_temp.act_as_nobody() returns void
language sql as $$ select set_config('request.jwt.claims', '', true); $$;

-- ---------------------------------------------------------------------------
-- Shape and privileges
-- ---------------------------------------------------------------------------

select has_table('public', 'account_deletions', 'the pending-deletion table exists');

select ok(
  (select relrowsecurity from pg_class where oid = 'public.account_deletions'::regclass)
  and (select relrowsecurity from pg_class where oid = 'private.account_deletion_mail'::regclass),
  'both tables have row level security on'
);

select ok(
  not exists (
    select 1
      from (values ('anon'), ('authenticated'), ('service_role')) as r(role)
     cross join (values ('insert'), ('update'), ('delete'), ('truncate')) as p(priv)
     where has_table_privilege(r.role, 'public.account_deletions', p.priv)
        or has_table_privilege(r.role, 'private.account_deletion_mail', p.priv)
  )
  and not has_table_privilege('anon', 'public.account_deletions', 'select')
  and not has_table_privilege('authenticated', 'private.account_deletion_mail', 'select'),
  'nobody writes either table directly, and anon reads neither'
);

select ok(
  (select bool_and(p.prosecdef and p.proconfig @> array['search_path=""'])
     from pg_proc p
    where p.oid in ('public.request_account_deletion(uuid, boolean)'::regprocedure,
                    'public.cancel_account_deletion()'::regprocedure,
                    'public.account_deletion_preview()'::regprocedure,
                    'public.due_account_deletion_mail()'::regprocedure,
                    'public.record_account_deletion_mail(uuid, uuid)'::regprocedure,
                    'private.delete_account(uuid)'::regprocedure,
                    'private.run_account_deletions(integer)'::regprocedure,
                    'private.deletion_pending(uuid)'::regprocedure)),
  'every new function is security definer with search_path pinned'
);

select ok(
  (select bool_and(has_function_privilege('authenticated', f.sig, 'execute')
                   and not has_function_privilege('anon', f.sig, 'execute'))
     from (values ('public.request_account_deletion(uuid, boolean)'),
                  ('public.cancel_account_deletion()'),
                  ('public.account_deletion_preview()')) as f(sig)),
  'request, cancel and the preview are for authenticated, never anon'
);

select ok(
  (select bool_and(has_function_privilege('service_role', f.sig, 'execute')
                   and not has_function_privilege('authenticated', f.sig, 'execute')
                   and not has_function_privilege('anon', f.sig, 'execute'))
     from (values ('public.due_account_deletion_mail()'),
                  ('public.record_account_deletion_mail(uuid, uuid)')) as f(sig)),
  'the mail queue is for the service role only'
);

select ok(
  not exists (
    select 1
      from (values ('private.delete_account(uuid)'),
                   ('private.run_account_deletions(integer)'),
                   ('private.deletion_pending(uuid)'),
                   ('private.call_account_deletion_route()'),
                   ('private.schedule_account_deletion()')) as f(sig)
     cross join (values ('anon'), ('authenticated'), ('service_role')) as r(role)
     where has_function_privilege(r.role, f.sig, 'execute')
  ),
  'no API role can run a deletion, the job or its schedule'
);

select is(private.schedule_account_deletion(), 'no_pg_cron',
  'scheduling answers no_pg_cron where pg_cron is not on');

select ok(
  (select array['account_deletion_requested', 'account_deletion_reminder', 'account_deleted']
          <@ enum_range(null::private.email_kind)::text[]),
  'the three email kinds exist'
);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------
--   ...708001  Student One: in Sole's class, in Founder's live session, with email log rows
--   ...708002  Student Two: in Sole's class
--   ...708010  Sole: the only teacher of a workspace with students
--   ...708020  Founder: started a workspace Colleague and Later teach in
--   ...708021  Colleague, chosen to take over;  ...708022  Later, a second colleague
--   ...708030  Payer: started a workspace with an active subscription
--   ...708040  a platform owner

insert into auth.users (id, email, aud, role, raw_app_meta_data, raw_user_meta_data,
                        email_confirmed_at, created_at)
select v.id::uuid, v.email, 'authenticated', 'authenticated', '{"provider": "email"}', '{}', now(),
       now() - v.age
  from (values
    ('00000000-0000-0000-0000-000000708001', 'Student.One@Example.test', interval '60 days'),
    ('00000000-0000-0000-0000-000000708002', 'student-two@example.test', interval '60 days'),
    ('00000000-0000-0000-0000-000000708010', 'sole@example.test', interval '60 days'),
    ('00000000-0000-0000-0000-000000708020', 'founder@example.test', interval '60 days'),
    ('00000000-0000-0000-0000-000000708021', 'colleague@example.test', interval '50 days'),
    ('00000000-0000-0000-0000-000000708022', 'later@example.test', interval '40 days'),
    ('00000000-0000-0000-0000-000000708030', 'payer@example.test', interval '60 days'),
    ('00000000-0000-0000-0000-000000708040', 'owner@example.test', interval '60 days')
  ) as v(id, email, age);

-- Profiles are made by the auth trigger; their seniority follows the accounts'.
update public.profiles p set created_at = u.created_at from auth.users u
 where u.id = p.id and u.email like '%example.test';

create temp table orgs_of (label text primary key, id uuid);
insert into orgs_of values
  ('sole', public.register_instructor('00000000-0000-0000-0000-000000708010', 'Sole workspace')),
  ('founded', public.register_instructor('00000000-0000-0000-0000-000000708020', 'Founded')),
  ('paid', public.register_instructor('00000000-0000-0000-0000-000000708030', 'Paid workspace')),
  ('owned', public.register_instructor('00000000-0000-0000-0000-000000708040', 'Owner own'));
grant select on orgs_of to authenticated;

update public.profiles
   set org_id = (select id from orgs_of where label = 'founded'), role = 'instructor'
 where id in ('00000000-0000-0000-0000-000000708021', '00000000-0000-0000-0000-000000708022');
update public.profiles
   set org_id = (select id from orgs_of where label = 'sole'), role = 'student'
 where id in ('00000000-0000-0000-0000-000000708001', '00000000-0000-0000-0000-000000708002');

insert into private.platform_owners (profile_id, note)
values ('00000000-0000-0000-0000-000000708040', 'owner');

insert into public.workspace_billing (org_id, stripe_customer_id, status, livemode)
select id, 'cus_708', 'active', false from orgs_of where label = 'paid';

insert into public.classes (id, org_id, name)
select '00000000-0000-0000-0000-0000007080c0', id, 'Sole class' from orgs_of where label = 'sole';
insert into public.class_members (class_id, profile_id) values
  ('00000000-0000-0000-0000-0000007080c0', '00000000-0000-0000-0000-000000708001'),
  ('00000000-0000-0000-0000-0000007080c0', '00000000-0000-0000-0000-000000708002');

-- A bank in each workspace with a live session.
insert into public.item_banks (id, org_id, name)
select v.bank::uuid, o.id, v.name
  from (values ('00000000-0000-0000-0000-0000007080ba', 'sole', 'Sole bank'),
               ('00000000-0000-0000-0000-0000007080bb', 'founded', 'Founded bank')) v(bank, label, name)
  join orgs_of o on o.label = v.label;
insert into public.items (bank_id, org_id, type, status, content, answer_key, scoring)
select b.id, b.org_id, 'multiple_choice', 'published', '{}', '{}', '{}'
  from public.item_banks b
 where b.id in ('00000000-0000-0000-0000-0000007080ba', '00000000-0000-0000-0000-0000007080bb');

create temp table started (label text primary key, id uuid);
grant select, insert on started to authenticated;
set local role authenticated;
select pg_temp.act_as('00000000-0000-0000-0000-000000708010');
insert into started
  select 'sole', public.start_session('00000000-0000-0000-0000-0000007080ba'::uuid, null);
select pg_temp.act_as('00000000-0000-0000-0000-000000708020');
insert into started
  select 'founder', public.start_session('00000000-0000-0000-0000-0000007080bb'::uuid, null);
reset role;
select pg_temp.act_as_nobody();
update public.sessions set status = 'ended' where id = (select id from started where label = 'sole');

insert into public.participants (session_id, org_id, profile_id, display_name, rejoin_hash)
select s.id, s.org_id, '00000000-0000-0000-0000-000000708001', 'Student One', '\x00'
  from public.sessions s where s.id = (select id from started where label = 'founder');

select public.log_email_send('welcome', 'Student.One@Example.test',
                             '00000000-0000-0000-0000-000000708001');

-- ---------------------------------------------------------------------------
-- Nobody signed out may ask
-- ---------------------------------------------------------------------------

set local role anon;
select throws_ok(
  $$ select * from public.request_account_deletion() $$,
  '42501', null, 'anon cannot ask for a deletion'
);
select throws_ok(
  $$ select public.cancel_account_deletion() $$,
  '42501', null, 'anon cannot cancel one'
);
reset role;

set local role authenticated;
select pg_temp.act_as_nobody();
select throws_ok(
  $$ select * from public.request_account_deletion() $$,
  '42501', null, 'a request with no account behind it is refused'
);
reset role;

-- ---------------------------------------------------------------------------
-- A student asks for their own account, and only their own
-- ---------------------------------------------------------------------------

set local role authenticated;
select pg_temp.act_as('00000000-0000-0000-0000-000000708001');

select is(
  (select row(p.role, p.class_count, p.pending_delete_after is null)::text
     from public.account_deletion_preview() p),
  row('student', 1, true)::text,
  'the preview tells a student how many classes they leave'
);

select is(
  (select row(r.outcome, r.delete_after = now() + interval '14 days')::text
     from public.request_account_deletion() r),
  row('requested', true)::text,
  'a student asks, and the day is 14 days on'
);

select is(
  (select r.outcome from public.request_account_deletion() r),
  'already_requested',
  'asking again keeps the first date'
);

select is(
  (select count(*)::integer from public.account_deletions),
  1,
  'they read their own row'
);

select throws_ok(
  $$ update public.account_deletions set delete_after = now() + interval '1 year' $$,
  '42501', null, 'they cannot move their date by hand'
);

select throws_ok(
  $$ insert into public.account_deletions (profile_id, delete_after)
     values ('00000000-0000-0000-0000-000000708002', now() + interval '1 day') $$,
  '42501', null, 'nobody writes a row for someone else'
);

select pg_temp.act_as('00000000-0000-0000-0000-000000708002');
select is(
  (select count(*)::integer from public.account_deletions),
  0,
  'another account sees nothing of it'
);
reset role;
select pg_temp.act_as_nobody();

select is(
  (select row(d.profile_id, d.cancelled_at is null)::text from public.account_deletions d),
  row('00000000-0000-0000-0000-000000708001'::uuid, true)::text,
  'the one row written is the caller''s, pending'
);

select is(
  (select row(e.actor_profile_id, e.actor_kind)::text from private.audit_events e
    where e.action = 'account_deletion_requested'
      and e.subject_profile_id = '00000000-0000-0000-0000-000000708001'),
  row('00000000-0000-0000-0000-000000708001'::uuid, 'student')::text,
  'asking is an audit event, by the student'
);

-- ---------------------------------------------------------------------------
-- The teachers' rules
-- ---------------------------------------------------------------------------

set local role authenticated;

select pg_temp.act_as('00000000-0000-0000-0000-000000708010');
select is(
  (select row(p.role, p.workspace_name, p.is_founder, p.colleagues, p.student_count,
              p.students_depend, p.has_subscription)::text
     from public.account_deletion_preview() p),
  row('instructor', 'Sole workspace', true, '[]'::jsonb, 2, true, false)::text,
  'the preview tells the last teacher their students depend on the workspace'
);
select is(
  (select r.outcome from public.request_account_deletion() r),
  'needs_close',
  'the last teacher of a workspace with students must agree to close it'
);
select is(
  (select count(*)::integer from public.account_deletions),
  0,
  '... and nothing is written'
);
select is(
  (select r.outcome from public.request_account_deletion(null, true) r),
  'requested',
  'agreeing to close it, they may ask'
);

select pg_temp.act_as('00000000-0000-0000-0000-000000708020');
select is(
  (select jsonb_array_length(p.colleagues) from public.account_deletion_preview() p),
  2,
  'a founder is shown the colleagues who could take over'
);
select is(
  (select r.outcome from public.request_account_deletion() r),
  'needs_successor',
  'a founder with colleagues must choose one to take over'
);
select is(
  (select r.outcome
     from public.request_account_deletion('00000000-0000-0000-0000-000000708001', false) r),
  'needs_successor',
  '... who is one of their colleagues'
);
select is(
  (select r.outcome
     from public.request_account_deletion('00000000-0000-0000-0000-000000708021', false) r),
  'requested',
  'naming a colleague, they may ask'
);

select pg_temp.act_as('00000000-0000-0000-0000-000000708022');
select is(
  (select r.outcome from public.request_account_deletion() r),
  'requested',
  'a teacher who did not start the workspace just asks'
);

select pg_temp.act_as('00000000-0000-0000-0000-000000708030');
select is(
  (select p.has_subscription from public.account_deletion_preview() p),
  true,
  'the preview says a subscription is running'
);
select is(
  (select r.outcome from public.request_account_deletion(null, true) r),
  'has_subscription',
  'a running subscription stops it: cancel in Billing first'
);

select pg_temp.act_as('00000000-0000-0000-0000-000000708040');
select is(
  (select r.outcome from public.request_account_deletion(null, true) r),
  'platform_owner',
  'a platform owner is refused'
);

-- ---------------------------------------------------------------------------
-- The lock, and cancelling
-- ---------------------------------------------------------------------------

select pg_temp.act_as('00000000-0000-0000-0000-000000708022');
select is(
  (select row(private.is_author(), private.current_org_id() is null)::text),
  row(false, true)::text,
  'a pending teacher is locked out of their workspace'
);
select is(
  (select count(*)::integer from public.item_banks),
  0,
  '... and reads none of its rows'
);
select is(public.cancel_account_deletion(), 'cancelled', 'they cancel');
select is(
  (select row(private.is_author(), private.current_org_id() is not null)::text),
  row(true, true)::text,
  'cancelling restores their workspace'
);
select ok(
  (select count(*) > 0 from public.item_banks),
  '... and its rows'
);
select is(public.cancel_account_deletion(), 'not_pending', 'cancelling twice changes nothing');
reset role;
select pg_temp.act_as_nobody();

select is(
  (select row(e.actor_profile_id, e.actor_kind)::text from private.audit_events e
    where e.action = 'account_deletion_cancelled'
      and e.subject_profile_id = '00000000-0000-0000-0000-000000708022'),
  row('00000000-0000-0000-0000-000000708022'::uuid, 'teacher')::text,
  'cancelling is an audit event'
);

-- ---------------------------------------------------------------------------
-- The day
-- ---------------------------------------------------------------------------

-- Student One and Sole are past their day, the founder is 1 day away, Later's cancelled row is
-- past its day too.
update public.account_deletions
   set requested_at = now() - interval '15 days', delete_after = now() - interval '1 day'
 where profile_id in ('00000000-0000-0000-0000-000000708001',
                      '00000000-0000-0000-0000-000000708010',
                      '00000000-0000-0000-0000-000000708022');
update public.account_deletions
   set requested_at = now() - interval '13 days', delete_after = now() + interval '1 day'
 where profile_id = '00000000-0000-0000-0000-000000708020';

select is(
  (select private.run_account_deletions() -> 'outcomes'),
  '{"deleted": 2}'::jsonb,
  'the job deletes the two accounts past their day'
);

select is(
  (select array_agg(u.email::text order by u.email) from auth.users u
    where u.id in ('00000000-0000-0000-0000-000000708001', '00000000-0000-0000-0000-000000708010',
                   '00000000-0000-0000-0000-000000708020', '00000000-0000-0000-0000-000000708022')),
  array['founder@example.test', 'later@example.test'],
  'only those two: not the one still days away, not the cancelled one'
);

select ok(
  not exists (select 1 from public.profiles p
               where p.id in ('00000000-0000-0000-0000-000000708001',
                              '00000000-0000-0000-0000-000000708010'))
  and not exists (select 1 from public.account_deletions d
                   where d.profile_id in ('00000000-0000-0000-0000-000000708001',
                                          '00000000-0000-0000-0000-000000708010')),
  'their profiles and rows are gone with them'
);

select is(
  (select row(p.display_name, p.profile_id)::text from public.participants p
    where p.session_id = (select id from started where label = 'founder')),
  row('Deleted student', null::uuid)::text,
  'the student''s live answer stays with the workspace, under no name'
);

select ok(
  not exists (select 1 from public.sessions s
               where s.id = (select id from started where label = 'sole')),
  'a session in a workspace with no teacher left goes with its host, as the sweep would take it'
);

select is(
  (select row(o.emptied_at is not null, o.founder_id)::text from public.orgs o
    where o.id = (select id from orgs_of where label = 'sole')),
  row(true, null::uuid)::text,
  'the last teacher''s workspace is marked emptied, for the sweep''s memberless rule'
);

select is(
  (select count(*)::integer from public.class_members m
    where m.class_id = '00000000-0000-0000-0000-0000007080c0'),
  0,
  'its students are off its classes'
);

select is(
  (select row(p.org_id is not null, p.role)::text from public.profiles p
    where p.id = '00000000-0000-0000-0000-000000708002'),
  row(true, 'student')::text,
  'the other student keeps their account'
);

select is(
  (select l.recipient_email from private.email_log l
    where l.kind = 'welcome' and l.profile_id is null
    order by l.created_at desc limit 1),
  'sha256:' || encode(sha256(convert_to('student.one@example.test', 'UTF8')), 'hex'),
  'their email log rows keep a hash of the address, not the address'
);

select is(
  (select array_agg(row(e.actor_profile_id, e.actor_kind)::text order by e.subject_profile_id)
     from private.audit_events e
    where e.action = 'account_deletion_completed'),
  array[row(null::uuid, 'system')::text, row(null::uuid, 'system')::text],
  'each deletion is an audit event, by the system'
);

select ok(
  exists (select 1 from private.audit_events e
           where e.action = 'account_deletion_requested'
             and e.actor_profile_id = '00000000-0000-0000-0000-000000708001'),
  'earlier audit events keep the account''s id'
);

select is(
  (select array_agg(m.kind || ':' || m.email order by m.kind, m.email collate "C")
     from private.account_deletion_mail m),
  array['deleted:Student.One@Example.test', 'deleted:sole@example.test',
        'reminder:founder@example.test'],
  'the done notices and the founder''s 2-day reminder are queued'
);

select is(
  (select private.run_account_deletions() - 'mail'),
  '{"outcomes": {}, "reminders": 0}'::jsonb,
  'a second run the same day does nothing'
);

-- The founder's day comes.
update public.account_deletions
   set requested_at = now() - interval '15 days', delete_after = now() - interval '1 minute'
 where profile_id = '00000000-0000-0000-0000-000000708020';
select is(
  (select private.run_account_deletions() -> 'outcomes'),
  '{"deleted": 1}'::jsonb,
  'the founder is deleted on their day'
);
select is(
  (select o.founder_id from public.orgs o where o.id = (select id from orgs_of where label = 'founded')),
  '00000000-0000-0000-0000-000000708021'::uuid,
  'the colleague they chose now holds the workspace'
);
select is(
  (select s.host_id from public.sessions s where s.id = (select id from started where label = 'founder')),
  '00000000-0000-0000-0000-000000708021'::uuid,
  'their live session is handed over, ended'
);
select is(
  (select s.status::text from public.sessions s
    where s.id = (select id from started where label = 'founder')),
  'ended',
  '... and ended, as on a removal'
);

-- The route's side.
set local role service_role;
select is(
  (select count(*)::integer from public.due_account_deletion_mail() d where d.kind = 'reminder'),
  0,
  'the founder''s reminder went with their account'
);
select ok(
  public.record_account_deletion_mail(
    (select d.id from public.due_account_deletion_mail() d
      where d.email = 'sole@example.test')),
  'a sent notice is dropped'
);
select is(
  (select count(*)::integer from public.due_account_deletion_mail()),
  2,
  '... and the rest stay queued'
);
reset role;

select * from finish();
rollback;
