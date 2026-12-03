-- Reminders before access ends (#665, milestone S17: Plans, ADR 0020). The database decides who
-- is owed which email and remembers what went out; `/api/cron/access-reminders` sends them.
--
-- What is held here:
--   1. Shape and privileges: private.access_reminders_sent has RLS on and no grants; the two
--      functions are the server's (service_role) and nobody else's; the cron entry points are the
--      owner's alone.
--   2. Windows, in Mountain calendar days to the grant's last day: a semester pass or a Program
--      trial gives 'founder_7d' (2 to 7 days) and 'founder_1d' (today or tomorrow); a Program
--      contract gives 'founder_30d' (30 days or fewer) and the owner's 'owner_60d' (31 to 60)
--      and 'owner_30d' (30 or fewer). Nothing further out, and no other kind.
--   3. Exclusions: a revoked or expired grant; a reminder already sent for the same end (an
--      extended contract is owed again); a founder reminder when another grant outlasts this
--      one, or the workspace has a live subscription; a founder reminder when the workspace has
--      no founder (the owner's still go).
--   4. Recording: once per grant and reminder; a second record for the same end changes nothing.
--   5. The pg_cron job: without pg_cron nothing is scheduled; with it there is exactly one
--      'learn-access-reminders', daily at 15:05 UTC (08:05 MST, 09:05 MDT), calling the route
--      through private.call_access_reminders_route(), which answers 'no_pg_net' here.
--
-- Runs with `pnpm test:db`. Fixture ids of its own (…665…); the closing rollback removes them.
begin;
create extension if not exists pgtap with schema extensions;
select plan(43);

-- ---------------------------------------------------------------------------
-- 1. Shape and privileges
-- ---------------------------------------------------------------------------

select has_table('private', 'access_reminders_sent', 'the sent-reminder table exists');

select ok(
  (select c.relrowsecurity from pg_class c where c.oid = 'private.access_reminders_sent'::regclass),
  'row level security is on'
);

select ok(
  (select bool_and(not has_table_privilege(r, 'private.access_reminders_sent', p))
     from unnest(array['anon', 'authenticated', 'service_role']) as r,
          unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE']) as p),
  'no client role may read or write it directly'
);

select ok(
  exists (
    select 1 from pg_constraint
     where conrelid = 'private.access_reminders_sent'::regclass
       and contype = 'u'
       and pg_get_constraintdef(oid) = 'UNIQUE (grant_id, reminder)'),
  'one row per grant and reminder'
);

select ok(
  (select bool_and(not has_function_privilege(r, f, 'execute'))
     from unnest(array['anon', 'authenticated']) as r,
          unnest(array[
            'public.due_access_reminders()',
            'public.record_access_reminder(uuid, text, timestamptz, text)'
          ]) as f),
  'no client (anon, a signed-in teacher) may call either function'
);

select ok(
  has_function_privilege('service_role', 'public.due_access_reminders()', 'execute')
    and has_function_privilege('service_role',
      'public.record_access_reminder(uuid, text, timestamptz, text)', 'execute'),
  'the server (service_role) may call both'
);

select ok(
  (select bool_and(not has_function_privilege(r, f, 'execute'))
     from unnest(array['anon', 'authenticated', 'service_role']) as r,
          unnest(array[
            'private.call_access_reminders_route()',
            'private.schedule_access_reminders()'
          ]) as f),
  'only the owner (pg_cron, the SQL editor) calls the route or schedules the job'
);

select ok(
  (select p.prosecdef and p.proconfig @> array['search_path=""']
     from pg_proc p where p.oid = 'public.due_access_reminders()'::regprocedure),
  'the due list runs as its owner with an empty search_path'
);

-- ---------------------------------------------------------------------------
-- Cast, as the superuser
-- ---------------------------------------------------------------------------

insert into auth.users (id, email, aud, role, raw_app_meta_data, raw_user_meta_data)
select ('00000000-0000-0000-0000-0000006650' || lpad(to_hex(g), 2, '0'))::uuid,
       'founder' || g || '@reminders.test', 'authenticated', 'authenticated',
       '{"provider": "email"}', '{}'
  from generate_series(1, 20) as g;

insert into public.orgs (id, name, self_registered)
select ('00000000-0000-0000-0000-000000665f' || lpad(to_hex(g), 2, '0'))::uuid,
       'Reminders ' || g || ' 665', true
  from generate_series(1, 20) as g;

update public.profiles p
   set org_id = ('00000000-0000-0000-0000-000000665f' || right(p.id::text, 2))::uuid,
       role = 'instructor'
 where p.id::text like '00000000-0000-0000-0000-0000006650%';

update public.orgs o
   set founder_id = ('00000000-0000-0000-0000-0000006650' || right(o.id::text, 2))::uuid
 where o.id::text like '00000000-0000-0000-0000-000000665f%';

-- Workspace 13 has no founder (its founder's account is gone).
update public.orgs set founder_id = null where id = '00000000-0000-0000-0000-000000665f0d';

-- Workspace 15 subscribes in this database's Stripe mode.
insert into public.workspace_billing
  (org_id, stripe_customer_id, stripe_subscription_id, status, price_lookup_key,
   current_period_end, livemode)
values
  ('00000000-0000-0000-0000-000000665f0f', 'cus_665_f', 'sub_665_f', 'active',
   'learn_monthly_v1', now() + interval '30 days',
   (select livemode from private.billing_config));

-- Grant ids end in the workspace number, then a letter for a second grant in one workspace.
insert into public.access_grants
  (id, org_id, kind, plan, teacher_cap, starts_on, expires_at, revoked_at, granted_by, source_ref)
values
  -- 1: a semester pass with 4 days left: founder_7d.
  ('00000000-0000-0000-0000-00000066a001', '00000000-0000-0000-0000-000000665f01', 'semester',
   'team', 5, null, now() + interval '4 days', null, 'offer_code:owner', 'cs_665_1'),
  -- 2: a Program trial with 4 days left: founder_7d.
  ('00000000-0000-0000-0000-00000066a002', '00000000-0000-0000-0000-000000665f02',
   'program_trial', 'program', 15, null, now() + interval '4 days', null, 'program:owner', null),
  -- 3: a Program trial ending in 12 hours: founder_1d only.
  ('00000000-0000-0000-0000-00000066a003', '00000000-0000-0000-0000-000000665f03',
   'program_trial', 'program', 15, null, now() + interval '12 hours', null, 'program:owner', null),
  -- 4: a semester pass with 12 days left: nothing yet.
  ('00000000-0000-0000-0000-00000066a004', '00000000-0000-0000-0000-000000665f04', 'semester',
   'individual', 1, null, now() + interval '12 days', null, 'offer_code:owner', 'cs_665_4'),
  -- 5: a Program contract with 20 days left: founder_30d and owner_30d.
  ('00000000-0000-0000-0000-00000066a005', '00000000-0000-0000-0000-000000665f05', 'program',
   'program', 40, current_date - 300, now() + interval '20 days', null, 'program:owner',
   'INV-665-5'),
  -- 6: a Program contract with 45 days left: owner_60d only.
  ('00000000-0000-0000-0000-00000066a006', '00000000-0000-0000-0000-000000665f06', 'program',
   'program', 80, current_date - 300, now() + interval '45 days', null, 'program:owner',
   'INV-665-6'),
  -- 7: a Program contract with 90 days left: nothing yet.
  ('00000000-0000-0000-0000-00000066a007', '00000000-0000-0000-0000-000000665f07', 'program',
   'program', 40, current_date - 200, now() + interval '90 days', null, 'program:owner',
   'INV-665-7'),
  -- 8: a revoked Program trial that would have had 4 days left.
  ('00000000-0000-0000-0000-00000066a008', '00000000-0000-0000-0000-000000665f08',
   'program_trial', 'program', 15, null, now() + interval '4 days', now() - interval '1 day',
   'program:owner', null),
  -- 9: a semester pass that ended yesterday.
  ('00000000-0000-0000-0000-00000066a009', '00000000-0000-0000-0000-000000665f09', 'semester',
   'team', 5, null, now() - interval '1 day', null, 'offer_code:owner', 'cs_665_9'),
  -- 10: a beta pass with 4 days left: not a kind that is reminded.
  ('00000000-0000-0000-0000-00000066a010', '00000000-0000-0000-0000-000000665f0a', 'beta',
   null, null, null, now() + interval '4 days', null, 'beta:owner', null),
  -- 11: a revoked Program contract that would have had 20 days left.
  ('00000000-0000-0000-0000-00000066a011', '00000000-0000-0000-0000-000000665f0b', 'program',
   'program', 40, current_date - 300, now() + interval '20 days', now() - interval '1 hour',
   'program:owner', 'INV-665-11'),
  -- 12: a semester pass with 4 days left, outlasted by a Program contract in the same workspace.
  ('00000000-0000-0000-0000-00000066a012', '00000000-0000-0000-0000-000000665f0c', 'semester',
   'team', 5, null, now() + interval '4 days', null, 'offer_code:owner', 'cs_665_12'),
  ('00000000-0000-0000-0000-00000066b012', '00000000-0000-0000-0000-000000665f0c', 'program',
   'program', 40, current_date, now() + interval '300 days', null, 'program:owner',
   'INV-665-12'),
  -- 13: a Program contract with 20 days left in a workspace with no founder: owner_30d only.
  ('00000000-0000-0000-0000-00000066a013', '00000000-0000-0000-0000-000000665f0d', 'program',
   'program', 15, current_date - 300, now() + interval '20 days', null, 'program:owner',
   'INV-665-13'),
  -- 14: a Program trial with 4 days left, its founder_7d already sent: nothing.
  ('00000000-0000-0000-0000-00000066a014', '00000000-0000-0000-0000-000000665f0e',
   'program_trial', 'program', 15, null, now() + interval '4 days', null, 'program:owner', null),
  -- 15: a semester pass with 4 days left in a workspace that has since subscribed.
  ('00000000-0000-0000-0000-00000066a015', '00000000-0000-0000-0000-000000665f0f', 'semester',
   'team', 5, null, now() + interval '4 days', null, 'offer_code:owner', 'cs_665_15');

insert into private.access_reminders_sent (grant_id, reminder, ends_at)
select g.id, 'founder_7d', g.expires_at
  from public.access_grants g where g.id = '00000000-0000-0000-0000-00000066a014';

-- Only this test's grants: the seed may carry grants of its own.
create temporary view due_665 as
  select d.*
    from public.due_access_reminders() d
   where d.grant_id::text like '00000000-0000-0000-0000-00000066%';
grant select on due_665 to service_role;

-- ---------------------------------------------------------------------------
-- 2 and 3. What is due
-- ---------------------------------------------------------------------------

set local role service_role;

select set_eq(
  $$ select right(grant_id::text, 4), reminder from due_665 $$,
  $$ values ('a001', 'founder_7d'), ('a002', 'founder_7d'), ('a003', 'founder_1d'),
            ('a005', 'founder_30d'), ('a005', 'owner_30d'), ('a006', 'owner_60d'),
            ('a013', 'owner_30d') $$,
  'exactly the reminders in each window are due, and nothing excluded'
);

select is(
  (select row(d.grant_kind, d.founder_email, d.workspace_name, d.ends_at = g.expires_at)::text
     from due_665 d join public.access_grants g on g.id = d.grant_id
    where d.reminder = 'founder_7d' and right(d.grant_id::text, 4) = 'a001'),
  row('semester', 'founder1@reminders.test', 'Reminders 1 665', true)::text,
  'a semester pass: its kind, the founder''s address, the workspace''s name and its end'
);

select is(
  (select row(d.grant_kind, d.founder_email, d.workspace_name, d.contract_ref)::text
     from due_665 d where d.reminder = 'owner_30d' and right(d.grant_id::text, 4) = 'a005'),
  row('program', 'founder5@reminders.test', 'Reminders 5 665', 'INV-665-5')::text,
  'the owner''s reminder carries the founder''s address and the contract reference'
);

select is(
  (select d.contract_ref from due_665 d
    where d.reminder = 'founder_30d' and right(d.grant_id::text, 4) = 'a005'),
  null,
  'a founder''s reminder never carries the contract reference'
);

select is(
  (select d.founder_email from due_665 d where right(d.grant_id::text, 4) = 'a013'),
  null,
  'a workspace with no founder: the owner is still told, with no address'
);

select ok(
  not exists (select 1 from due_665 where right(grant_id::text, 4) in ('a004', 'a007')),
  'a pass 12 days out and a contract 90 days out are not due yet'
);

select ok(
  not exists (select 1 from due_665 where right(grant_id::text, 4) in ('a008', 'a011')),
  'a revoked trial or contract is never reminded'
);

select ok(
  not exists (select 1 from due_665 where right(grant_id::text, 4) = 'a009'),
  'an expired pass is never reminded'
);

select ok(
  not exists (select 1 from due_665 where right(grant_id::text, 4) = 'a010'),
  'a beta pass is not a kind that is reminded'
);

select ok(
  not exists (select 1 from due_665 where right(grant_id::text, 4) = 'a014'),
  'a reminder already sent for this end is not due again'
);

select ok(
  not exists (select 1 from due_665 where right(grant_id::text, 4) = 'a012'),
  'a pass outlasted by another grant in the workspace is not reminded'
);

select ok(
  not exists (select 1 from due_665 where right(grant_id::text, 4) = 'b012'),
  'and that 300-day contract is not due either'
);

select ok(
  not exists (select 1 from due_665 where right(grant_id::text, 4) = 'a015'),
  'a pass in a workspace that now subscribes is not reminded'
);

select ok(
  not exists (
    select 1 from due_665
     where (reminder like 'founder_%' and founder_email is null)
        or (grant_kind = 'program' and reminder in ('founder_7d', 'founder_1d'))
        or (grant_kind <> 'program' and reminder in ('founder_30d', 'owner_60d', 'owner_30d'))),
  'no reminder of the wrong kind, and no founder reminder without an address'
);

-- ---------------------------------------------------------------------------
-- 4. Recording
-- ---------------------------------------------------------------------------

select is(
  public.record_access_reminder(
    '00000000-0000-0000-0000-00000066a001', 'founder_7d',
    (select expires_at from public.access_grants
      where id = '00000000-0000-0000-0000-00000066a001'),
    're_665_1'),
  true,
  'recording a sent reminder answers true'
);

select is(
  public.record_access_reminder(
    '00000000-0000-0000-0000-00000066a001', 'founder_7d',
    (select expires_at from public.access_grants
      where id = '00000000-0000-0000-0000-00000066a001'),
    're_665_1_again'),
  false,
  'recording it again for the same end changes nothing'
);

select ok(
  not exists (select 1 from due_665 where right(grant_id::text, 4) = 'a001'),
  'once recorded, it is no longer due'
);

select throws_ok(
  $$ select public.record_access_reminder('00000000-0000-0000-0000-00000066a002', 'founder_2d',
                                          now(), null) $$,
  '22023',
  null,
  'a reminder name that is not one of the five is refused'
);

select throws_ok(
  $$ select public.record_access_reminder('00000000-0000-0000-0000-0000006660ff', 'founder_7d',
                                          now(), null) $$,
  '22023',
  null,
  'a grant that does not exist is refused'
);

reset role;

select is(
  (select count(*)::int from private.access_reminders_sent
    where grant_id = '00000000-0000-0000-0000-00000066a001'),
  1,
  'one row for the grant and reminder'
);

select is(
  (select provider_id from private.access_reminders_sent
    where grant_id = '00000000-0000-0000-0000-00000066a001'),
  're_665_1',
  'the first send''s provider id is kept'
);

-- The owner extends contract 5 by a year after its reminders went out.
set local role service_role;
do $$
begin
  perform public.record_access_reminder(d.grant_id, d.reminder, d.ends_at, null)
     from due_665 d where right(d.grant_id::text, 4) = 'a005';
end;
$$;
select ok(
  not exists (select 1 from due_665 where right(grant_id::text, 4) = 'a005'),
  'contract 5''s reminders are recorded'
);
reset role;

update public.access_grants set expires_at = now() + interval '25 days'
 where id = '00000000-0000-0000-0000-00000066a005';

set local role service_role;
select set_eq(
  $$ select reminder from due_665 where right(grant_id::text, 4) = 'a005' $$,
  $$ values ('founder_30d'), ('owner_30d') $$,
  'a contract extended to a new end is owed its reminders again'
);
select is(
  public.record_access_reminder(
    '00000000-0000-0000-0000-00000066a005', 'owner_30d',
    (select expires_at from public.access_grants
      where id = '00000000-0000-0000-0000-00000066a005'),
    null),
  true,
  'and recording one for the new end answers true'
);
reset role;

select is(
  (select count(*)::int from private.access_reminders_sent
    where grant_id = '00000000-0000-0000-0000-00000066a005' and reminder = 'owner_30d'),
  1,
  'still one row for that grant and reminder, now about the new end'
);

-- A deleted grant takes its rows with it.
delete from public.access_grants where id = '00000000-0000-0000-0000-00000066a014';
select is(
  (select count(*)::int from private.access_reminders_sent
    where grant_id = '00000000-0000-0000-0000-00000066a014'),
  0,
  'rows go with their grant'
);

-- A teacher cannot call either function.
set local role authenticated;
select throws_ok(
  $$ select * from public.due_access_reminders() $$,
  '42501',
  null,
  'a signed-in teacher is refused the due list'
);
select throws_ok(
  $$ select public.record_access_reminder('00000000-0000-0000-0000-00000066a002', 'founder_7d',
                                          now(), null) $$,
  '42501',
  null,
  'and refused recording one'
);
reset role;

-- ---------------------------------------------------------------------------
-- 5. The pg_cron job
-- ---------------------------------------------------------------------------

select is(
  private.call_access_reminders_route(),
  'no_pg_net',
  'without pg_net, the cron function does nothing and raises nothing'
);

select ok(
  not exists (select 1 from pg_extension where extname = 'pg_cron'),
  'this stack starts without pg_cron, as a fresh replay does'
);

select is(
  private.schedule_access_reminders(),
  'no_pg_cron',
  'without pg_cron, scheduling does nothing and raises nothing'
);

create extension pg_cron with schema pg_catalog;

select is(private.schedule_access_reminders(), 'scheduled', 'with pg_cron, the first call schedules');
select is(private.schedule_access_reminders(), 'updated', 'a second call updates the same job');

select is(
  (select count(*)::int from cron.job where jobname = 'learn-access-reminders'),
  1,
  'exactly one access-reminder job exists after scheduling twice'
);

select is(
  (select row(j.schedule, j.command, j.active)::text
     from cron.job j where j.jobname = 'learn-access-reminders'),
  row('5 15 * * *', 'select private.call_access_reminders_route()', true)::text,
  'it calls the route daily at 15:05 UTC (08:05 MST, 09:05 MDT), and is active'
);

select * from finish();
rollback;
