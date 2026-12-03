-- Program trials and contracts (#664, milestone S17: Plans, ADR 0020): owner-issued through
-- `scripts/program.mjs` with the secret key, never priced in the app.
--
-- What is held here:
--   1. Privileges: the six functions are the server's (service_role) and nobody else's; a teacher
--      and anon can call none of them.
--   2. Trials: a founder's address finds the workspace they started and teach in; anyone else
--      is 'unknown_founder'. A trial is 30 days, plan program, the band's cap, no source_ref,
--      granted_by 'program:<created_by>', the note as reason. One trial per workspace, even after
--      it is revoked. Bands: S 15, M 40, L 80, XL an explicit cap 1..500; anything else is
--      'bad_band'.
--   3. Contracts: a contract replaces an open trial; it ends at the end of its last day in
--      Mountain time; its start is recorded; a second open contract is 'has_program'; ends on or
--      before starts is 'bad_dates'; an expired contract makes way for a renewal; several
--      campuses share one contract_ref.
--   4. Extending and revoking: extend moves the open contract's end; revoke closes the program
--      and program_trial grants and deletes nothing.
--   5. Caps by band through private.org_plan; program_workspace and list_program_grants.
--
-- Runs with `pnpm test:db`. Fixture ids of its own (…664…); the closing rollback removes them.
begin;
create extension if not exists pgtap with schema extensions;
select plan(64);

-- ---------------------------------------------------------------------------
-- Cast, as the superuser
-- ---------------------------------------------------------------------------

insert into auth.users (id, email, aud, role, raw_app_meta_data, raw_user_meta_data) values
  -- Fay started workspace A; Tom teaches there too; Sue is a student there.
  ('00000000-0000-0000-0000-0000006640a1', 'fay@program.test', 'authenticated', 'authenticated',
   '{"provider": "email"}', '{}'),
  ('00000000-0000-0000-0000-0000006640a2', 'tom@program.test', 'authenticated', 'authenticated',
   '{"provider": "email"}', '{}'),
  ('00000000-0000-0000-0000-0000006640a3', 'sue@program.test', 'authenticated', 'authenticated',
   '{"provider": "email"}', '{}'),
  -- Pat started workspace C (a nursing school), Dee workspace D (its second campus), Eve
  -- workspace E (an expired contract), Oli workspace B (a Stripe subscription).
  ('00000000-0000-0000-0000-0000006640c1', 'pat@program.test', 'authenticated', 'authenticated',
   '{"provider": "email"}', '{}'),
  ('00000000-0000-0000-0000-0000006640d1', 'dee@program.test', 'authenticated', 'authenticated',
   '{"provider": "email"}', '{}'),
  ('00000000-0000-0000-0000-0000006640e1', 'eve@program.test', 'authenticated', 'authenticated',
   '{"provider": "email"}', '{}'),
  ('00000000-0000-0000-0000-0000006640b1', 'oli@program.test', 'authenticated', 'authenticated',
   '{"provider": "email"}', '{}'),
  -- Max started workspace M but has since moved to A: he is not its founder in practice.
  ('00000000-0000-0000-0000-0000006640f1', 'max@program.test', 'authenticated', 'authenticated',
   '{"provider": "email"}', '{}');

-- Every founder here has confirmed their address (#664 follow-up: an unconfirmed address is never a
-- founder; program_founder_confirmed.test.sql holds that).
update auth.users set email_confirmed_at = now()
 where id::text like '00000000-0000-0000-0000-0000006640%';

insert into public.orgs (id, name, self_registered) values
  ('00000000-0000-0000-0000-000000664f0a', 'Program A 664', true),
  ('00000000-0000-0000-0000-000000664f0b', 'Program B 664', true),
  ('00000000-0000-0000-0000-000000664f0c', 'Program C 664', true),
  ('00000000-0000-0000-0000-000000664f0d', 'Program D 664', true),
  ('00000000-0000-0000-0000-000000664f0e', 'Program E 664', true),
  ('00000000-0000-0000-0000-000000664f0f', 'Program M 664', true);

update public.profiles set org_id = '00000000-0000-0000-0000-000000664f0a', role = 'instructor'
 where id in ('00000000-0000-0000-0000-0000006640a1', '00000000-0000-0000-0000-0000006640a2',
              '00000000-0000-0000-0000-0000006640f1');
update public.profiles set org_id = '00000000-0000-0000-0000-000000664f0a', role = 'student'
 where id = '00000000-0000-0000-0000-0000006640a3';
update public.profiles set org_id = '00000000-0000-0000-0000-000000664f0b', role = 'instructor'
 where id = '00000000-0000-0000-0000-0000006640b1';
update public.profiles set org_id = '00000000-0000-0000-0000-000000664f0c', role = 'instructor'
 where id = '00000000-0000-0000-0000-0000006640c1';
update public.profiles set org_id = '00000000-0000-0000-0000-000000664f0d', role = 'instructor'
 where id = '00000000-0000-0000-0000-0000006640d1';
update public.profiles set org_id = '00000000-0000-0000-0000-000000664f0e', role = 'instructor'
 where id = '00000000-0000-0000-0000-0000006640e1';

update public.orgs set founder_id = '00000000-0000-0000-0000-0000006640a1'
 where id = '00000000-0000-0000-0000-000000664f0a';
update public.orgs set founder_id = '00000000-0000-0000-0000-0000006640b1'
 where id = '00000000-0000-0000-0000-000000664f0b';
update public.orgs set founder_id = '00000000-0000-0000-0000-0000006640c1'
 where id = '00000000-0000-0000-0000-000000664f0c';
update public.orgs set founder_id = '00000000-0000-0000-0000-0000006640d1'
 where id = '00000000-0000-0000-0000-000000664f0d';
update public.orgs set founder_id = '00000000-0000-0000-0000-0000006640e1'
 where id = '00000000-0000-0000-0000-000000664f0e';
update public.orgs set founder_id = '00000000-0000-0000-0000-0000006640f1'
 where id = '00000000-0000-0000-0000-000000664f0f';

insert into public.workspace_billing
  (org_id, stripe_customer_id, stripe_subscription_id, status, price_lookup_key,
   current_period_end, livemode)
values
  ('00000000-0000-0000-0000-000000664f0b', 'cus_664_b', 'sub_664_b', 'active',
   'learn_monthly_v1', '2027-01-01 00:00:00+00', false);

-- Eve's last contract ran out without being revoked.
insert into public.access_grants
  (org_id, kind, plan, teacher_cap, starts_on, expires_at, granted_by, source_ref)
values
  ('00000000-0000-0000-0000-000000664f0e', 'program', 'program', 15, '2025-09-01',
   now() - interval '1 day', 'program:owner', 'INV-664-OLD');

-- ---------------------------------------------------------------------------
-- 1. Privileges
-- ---------------------------------------------------------------------------

select ok(
  (select bool_and(not has_function_privilege(r, f, 'execute'))
     from unnest(array['anon', 'authenticated']) as r,
          unnest(array[
            'public.grant_program_trial(text, text, integer, text, text)',
            'public.grant_program(text, text, integer, date, date, text, text, text)',
            'public.extend_program(text, date)',
            'public.revoke_program(text)',
            'public.list_program_grants()',
            'public.program_workspace(text)'
          ]) as f),
  'no client (anon, a signed-in teacher) may call any program function'
);

select ok(
  (select bool_and(has_function_privilege('service_role', f, 'execute'))
     from unnest(array[
            'public.grant_program_trial(text, text, integer, text, text)',
            'public.grant_program(text, text, integer, date, date, text, text, text)',
            'public.extend_program(text, date)',
            'public.revoke_program(text)',
            'public.list_program_grants()',
            'public.program_workspace(text)'
          ]) as f),
  'the server (service_role) may call every program function'
);

select ok(
  not has_column_privilege('authenticated', 'public.access_grants', 'starts_on', 'SELECT'),
  'a teacher never reads a contract''s start date'
);

-- ---------------------------------------------------------------------------
-- 2. Trials
-- ---------------------------------------------------------------------------

set local role service_role;

select results_eq(
  $$ select status from public.grant_program_trial(' Fay@Program.TEST ', 'm', null,
                                                   'Spring pilot', 'owner') $$,
  $$ values ('granted'::text) $$,
  'a founder''s address, however typed, gets a trial'
);

select results_eq(
  $$ select kind, plan, teacher_cap, source_ref, granted_by, reason, expires_at, starts_on
       from public.access_grants
      where org_id = '00000000-0000-0000-0000-000000664f0a' and kind = 'program_trial' $$,
  $$ values ('program_trial'::text, 'program'::text, 40, null::text, 'program:owner'::text,
             'Spring pilot'::text, now() + interval '30 days', null::date) $$,
  'the trial: 30 days, band M (40 teachers), no source_ref, the note as reason'
);

select results_eq(
  $$ select status, expires_at from public.grant_program_trial('fay@program.test', 'S', null,
                                                               null, 'owner') $$,
  $$ values ('trial_used'::text, null::timestamptz) $$,
  'a second trial for the workspace is refused'
);

select results_eq(
  $$ select status from public.grant_program_trial('tom@program.test', 'S', null, null,
                                                   'owner') $$,
  $$ values ('unknown_founder'::text) $$,
  'a teacher who did not start their workspace is not a founder'
);

select results_eq(
  $$ select status from public.grant_program_trial('sue@program.test', 'S', null, null,
                                                   'owner') $$,
  $$ values ('unknown_founder'::text) $$,
  'a student is not a founder'
);

select results_eq(
  $$ select status from public.grant_program_trial('max@program.test', 'S', null, null,
                                                   'owner') $$,
  $$ values ('unknown_founder'::text) $$,
  'a founder who now teaches in another workspace is refused, not guessed at'
);

select results_eq(
  $$ select status from public.grant_program_trial('nobody@program.test', 'S', null, null,
                                                   'owner') $$,
  $$ values ('unknown_founder'::text) $$,
  'an address with no account is unknown'
);

select results_eq(
  $$ select status from public.grant_program_trial(null, 'S', null, null, 'owner') $$,
  $$ values ('unknown_founder'::text) $$,
  'no address is unknown'
);

select results_eq(
  $$ select array_agg(r.status order by r.n)
       from (values (1, 'Q', null::integer), (2, 'XL', null), (3, 'XL', 501), (4, 'XL', 0),
                    (5, 'S', 20), (6, null, 15), (7, '', null)) as t (n, band, cap),
            lateral (select t.n, s.status
                       from public.grant_program_trial('pat@program.test', t.band, t.cap, null,
                                                       'owner') s) r $$,
  $$ values (array['bad_band', 'bad_band', 'bad_band', 'bad_band', 'bad_band', 'bad_band',
                   'bad_band']::text[]) $$,
  'an unknown band, XL without a cap or outside 1..500, and S with another cap are bad_band'
);

select is(
  (select count(*)::integer from public.access_grants
    where org_id = '00000000-0000-0000-0000-000000664f0c'),
  0,
  'a refused trial grants nothing'
);

select results_eq(
  $$ select status from public.grant_program_trial('pat@program.test', 'XL', 120, null,
                                                   'owner') $$,
  $$ values ('granted'::text) $$,
  'XL with an explicit cap is a trial'
);

select results_eq(
  $$ select status from public.grant_program_trial('dee@program.test', 'S', 15, null,
                                                   'owner') $$,
  $$ values ('granted'::text) $$,
  'S may name its own cap, 15'
);

reset role; -- org_plan is the owner's
select results_eq(
  $$ select plan, teacher_cap, source from private.org_plan('00000000-0000-0000-0000-000000664f0c') $$,
  $$ values ('program'::text, 120, 'program_trial'::text) $$,
  'org_plan reads the trial: XL, 120 teachers'
);
set local role service_role;

reset role; -- org_plan is the owner's
select results_eq(
  $$ select plan, teacher_cap, source from private.org_plan('00000000-0000-0000-0000-000000664f0a') $$,
  $$ values ('program'::text, 40, 'program_trial'::text) $$,
  'org_plan reads the trial: M, 40 teachers'
);
set local role service_role;

-- One trial per workspace, even after it is revoked.
select results_eq(
  $$ select status, grants_revoked from public.revoke_program('fay@program.test') $$,
  $$ values ('revoked'::text, 1) $$,
  'revoking ends the trial'
);

select results_eq(
  $$ select status from public.grant_program_trial('fay@program.test', 'S', null, null,
                                                   'owner') $$,
  $$ values ('trial_used'::text) $$,
  'a revoked trial still counts: one trial per workspace'
);

select is(
  (select count(*)::integer from public.access_grants
    where org_id = '00000000-0000-0000-0000-000000664f0a' and kind = 'program_trial'),
  1,
  'revoking deleted nothing'
);

reset role; -- org_plan is the owner's
select results_eq(
  $$ select plan, teacher_cap, source from private.org_plan('00000000-0000-0000-0000-000000664f0a') $$,
  $$ values (null::text, 10, 'none'::text) $$,
  'a revoked trial gives no plan: 10 teachers'
);
set local role service_role;

-- ---------------------------------------------------------------------------
-- 3. Contracts
-- ---------------------------------------------------------------------------

select results_eq(
  $$ select status from public.grant_program('pat@program.test', 'L', null, '2027-01-01',
                                             '2027-01-01', null, 'INV-664-1', 'owner') $$,
  $$ values ('bad_dates'::text) $$,
  'a contract that ends on the day it starts is refused'
);

select results_eq(
  $$ select status from public.grant_program('pat@program.test', 'L', null, '2027-01-01',
                                             '2026-12-31', null, 'INV-664-1', 'owner') $$,
  $$ values ('bad_dates'::text) $$,
  'a contract that ends before it starts is refused'
);

select results_eq(
  $$ select status from public.grant_program('pat@program.test', 'L', null, null, '2027-08-31',
                                             null, 'INV-664-1', 'owner') $$,
  $$ values ('bad_dates'::text) $$,
  'a contract needs a start'
);

select results_eq(
  $$ select status from public.grant_program('pat@program.test', 'L', null,
                                             (current_date - 400), (current_date - 30), null,
                                             'INV-664-1', 'owner') $$,
  $$ values ('bad_dates'::text) $$,
  'a contract that has already ended is refused'
);

select results_eq(
  $$ select status from public.grant_program('pat@program.test', 'XXL', null, '2027-01-01',
                                             '2027-08-31', null, 'INV-664-1', 'owner') $$,
  $$ values ('bad_band'::text) $$,
  'a contract with a bad band is refused'
);

select results_eq(
  $$ select status from public.grant_program('tom@program.test', 'L', null, '2027-01-01',
                                             '2027-08-31', null, 'INV-664-1', 'owner') $$,
  $$ values ('unknown_founder'::text) $$,
  'a contract for someone who did not start their workspace is refused'
);

select throws_ok(
  $$ select * from public.grant_program('pat@program.test', 'L', null, '2027-01-01',
                                        '2027-08-31', null, '  ', 'owner') $$,
  '22023', null,
  'a contract needs a contract reference'
);

select throws_ok(
  $$ select * from public.grant_program_trial('pat@program.test', 'L', null, repeat('x', 501),
                                              'owner') $$,
  '22023', null,
  'a note over 500 characters is refused'
);

select is(
  (select count(*)::integer from public.access_grants
    where org_id = '00000000-0000-0000-0000-000000664f0c' and kind = 'program'),
  0,
  'a refused contract grants nothing'
);

select results_eq(
  $$ select status, expires_at
       from public.grant_program(' PAT@program.test', 'L', null, '2027-01-01', '2027-08-31',
                                 'Mercy College, 3 campuses', ' INV-664-1 ', 'owner') $$,
  $$ values ('granted'::text, '2027-09-01 00:00:00 America/Denver'::timestamptz) $$,
  'a contract ends at the end of its last day in Mountain time'
);

select results_eq(
  $$ select kind, plan, teacher_cap, source_ref, granted_by, reason, starts_on
       from public.access_grants
      where org_id = '00000000-0000-0000-0000-000000664f0c' and kind = 'program' $$,
  $$ values ('program'::text, 'program'::text, 80, 'INV-664-1'::text, 'program:owner'::text,
             'Mercy College, 3 campuses'::text, '2027-01-01'::date) $$,
  'the contract: band L (80 teachers), its reference, its start, the note as reason'
);

select ok(
  (select revoked_at is not null from public.access_grants
    where org_id = '00000000-0000-0000-0000-000000664f0c' and kind = 'program_trial'),
  'the contract replaced the open trial'
);

reset role; -- org_plan is the owner's
select results_eq(
  $$ select plan, teacher_cap, source, ends_at
       from private.org_plan('00000000-0000-0000-0000-000000664f0c') $$,
  $$ values ('program'::text, 80, 'program'::text,
             '2027-09-01 00:00:00 America/Denver'::timestamptz) $$,
  'org_plan reads the contract: L, 80 teachers, until its end'
);
set local role service_role;

select results_eq(
  $$ select status from public.grant_program('pat@program.test', 'M', null, '2027-01-01',
                                             '2027-12-31', null, 'INV-664-2', 'owner') $$,
  $$ values ('has_program'::text) $$,
  'a second open contract is refused'
);

select results_eq(
  $$ select status from public.grant_program_trial('pat@program.test', 'S', null, null,
                                                   'owner') $$,
  $$ values ('has_program'::text) $$,
  'a workspace with a contract gets no trial'
);

select results_eq(
  $$ select status from public.grant_program('dee@program.test', 'S', null, '2027-01-01',
                                             '2027-08-31', 'second campus', 'INV-664-1',
                                             'owner') $$,
  $$ values ('granted'::text) $$,
  'a second campus shares the contract reference'
);

reset role; -- org_plan is the owner's
select results_eq(
  $$ select plan, teacher_cap, source from private.org_plan('00000000-0000-0000-0000-000000664f0d') $$,
  $$ values ('program'::text, 15, 'program'::text) $$,
  'each campus has its own band: S, 15 teachers'
);
set local role service_role;

select results_eq(
  $$ select status from public.grant_program('eve@program.test', 'XL', 200, '2026-09-01',
                                             '2027-08-31', 'renewal', 'INV-664-3', 'owner') $$,
  $$ values ('granted'::text) $$,
  'an expired contract makes way for a renewal'
);

select results_eq(
  $$ select count(*)::integer, count(revoked_at)::integer from public.access_grants
      where org_id = '00000000-0000-0000-0000-000000664f0e' and kind = 'program' $$,
  $$ values (2, 1) $$,
  'the expired contract is closed and kept'
);

reset role; -- org_plan is the owner's
select results_eq(
  $$ select plan, teacher_cap from private.org_plan('00000000-0000-0000-0000-000000664f0e') $$,
  $$ values ('program'::text, 200) $$,
  'XL with an explicit cap: 200 teachers'
);
set local role service_role;

-- ---------------------------------------------------------------------------
-- 4. Extending and revoking
-- ---------------------------------------------------------------------------

select results_eq(
  $$ select status, expires_at from public.extend_program('pat@program.test', '2027-12-31') $$,
  $$ values ('extended'::text, '2028-01-01 00:00:00 America/Denver'::timestamptz) $$,
  'extend moves the contract''s end'
);

select is(
  (select expires_at from public.access_grants
    where org_id = '00000000-0000-0000-0000-000000664f0c' and kind = 'program'
      and revoked_at is null),
  '2028-01-01 00:00:00 America/Denver'::timestamptz,
  'the grant carries the new end'
);

select results_eq(
  $$ select status from public.extend_program('pat@program.test', '2026-12-31') $$,
  $$ values ('bad_dates'::text) $$,
  'extend refuses an end on or before the start'
);

select results_eq(
  $$ select status from public.extend_program('pat@program.test', null) $$,
  $$ values ('bad_dates'::text) $$,
  'extend needs an end'
);

select results_eq(
  $$ select status from public.extend_program('fay@program.test', '2027-12-31') $$,
  $$ values ('no_program'::text) $$,
  'extend needs a contract to extend'
);

select results_eq(
  $$ select status from public.extend_program('tom@program.test', '2027-12-31') $$,
  $$ values ('unknown_founder'::text) $$,
  'extend refuses someone who did not start their workspace'
);

select results_eq(
  $$ select status, grants_revoked from public.revoke_program('pat@program.test') $$,
  $$ values ('revoked'::text, 1) $$,
  'revoke ends the contract (the trial it replaced is already closed)'
);

select results_eq(
  $$ select count(*)::integer, count(revoked_at)::integer from public.access_grants
      where org_id = '00000000-0000-0000-0000-000000664f0c' $$,
  $$ values (2, 2) $$,
  'revoke keeps the history: the trial and the contract, both closed'
);

select results_eq(
  $$ select status, grants_revoked from public.revoke_program('pat@program.test') $$,
  $$ values ('revoked'::text, 0) $$,
  'running revoke again revokes nothing'
);

select results_eq(
  $$ select status, grants_revoked from public.revoke_program('tom@program.test') $$,
  $$ values ('unknown_founder'::text, 0) $$,
  'revoke refuses someone who did not start their workspace'
);

reset role; -- org_plan is the owner's
select results_eq(
  $$ select plan, teacher_cap, source from private.org_plan('00000000-0000-0000-0000-000000664f0c') $$,
  $$ values (null::text, 10, 'none'::text) $$,
  'once revoked, the workspace has no plan and 10 teachers'
);
set local role service_role;

select results_eq(
  $$ select status from public.grant_program('pat@program.test', 'M', null, '2027-01-01',
                                             '2027-12-31', null, 'INV-664-4', 'owner') $$,
  $$ values ('granted'::text) $$,
  'a revoked contract makes way for a new one'
);

reset role; -- org_plan is the owner's
select results_eq(
  $$ select plan, teacher_cap from private.org_plan('00000000-0000-0000-0000-000000664f0c') $$,
  $$ values ('program'::text, 40) $$,
  'the new contract''s band: M, 40 teachers'
);
set local role service_role;

-- ---------------------------------------------------------------------------
-- 5. The workspace and the list
-- ---------------------------------------------------------------------------

select results_eq(
  $$ select org_id, workspace_name, subscription_id, subscription_status, subscription_counts
       from public.program_workspace('oli@program.test') $$,
  $$ values ('00000000-0000-0000-0000-000000664f0b'::uuid, 'Program B 664'::text,
             'sub_664_b'::text, 'active'::text, true) $$,
  'program_workspace names the workspace and its live subscription'
);

select results_eq(
  $$ select org_id, subscription_id, subscription_counts
       from public.program_workspace('fay@program.test') $$,
  $$ values ('00000000-0000-0000-0000-000000664f0a'::uuid, null::text, false) $$,
  'a workspace with no subscription'
);

select is(
  (select count(*)::integer from public.program_workspace('tom@program.test')),
  0,
  'program_workspace answers nothing for someone who did not start their workspace'
);

select results_eq(
  $$ select workspace_name, founder_email, kind, teacher_cap, contract_ref, state
       from public.list_program_grants()
      where workspace_name like 'Program % 664'
      order by workspace_name, kind = 'program', contract_ref $$,
  $$ values
       ('Program A 664'::text, 'fay@program.test'::text, 'program_trial'::text, 40, null::text,
        'revoked'::text),
       ('Program C 664', 'pat@program.test', 'program_trial', 120, null, 'revoked'),
       ('Program C 664', 'pat@program.test', 'program', 80, 'INV-664-1', 'revoked'),
       ('Program C 664', 'pat@program.test', 'program', 40, 'INV-664-4', 'active'),
       ('Program D 664', 'dee@program.test', 'program_trial', 15, null, 'revoked'),
       ('Program D 664', 'dee@program.test', 'program', 15, 'INV-664-1', 'active'),
       ('Program E 664', 'eve@program.test', 'program', 200, 'INV-664-3', 'active'),
       ('Program E 664', 'eve@program.test', 'program', 15, 'INV-664-OLD', 'revoked') $$,
  'list_program_grants: every program grant with its workspace, founder, band and state'
);

select is(
  (select count(*)::integer from public.list_program_grants()
    where kind not in ('program', 'program_trial')),
  0,
  'list_program_grants shows only program kinds'
);

-- Safe to replay: running a function again with the same inputs grants nothing twice.
select results_eq(
  $$ select status from public.grant_program('dee@program.test', 'S', null, '2027-01-01',
                                             '2027-08-31', 'second campus', 'INV-664-1',
                                             'owner') $$,
  $$ values ('has_program'::text) $$,
  'running a contract twice grants it once'
);

reset role;

-- ---------------------------------------------------------------------------
-- 6. Clients
-- ---------------------------------------------------------------------------

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-0000-0000-0000006640a1", "role": "authenticated"}', true);

select throws_ok(
  $$ select * from public.grant_program_trial('fay@program.test', 'XL', 500, null, 'me') $$,
  '42501', null,
  'a founder cannot grant themselves a trial'
);

select throws_ok(
  $$ select * from public.grant_program('fay@program.test', 'XL', 500, '2027-01-01',
                                        '2030-01-01', null, 'mine', 'me') $$,
  '42501', null,
  'a founder cannot grant themselves a contract'
);

select throws_ok(
  $$ select * from public.list_program_grants() $$,
  '42501', null,
  'a teacher cannot list program grants'
);

reset role;
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);

select throws_ok(
  $$ select * from public.extend_program('pat@program.test', '2030-01-01') $$,
  '42501', null,
  'anon cannot extend a contract'
);

reset role;

select * from finish();
rollback;
