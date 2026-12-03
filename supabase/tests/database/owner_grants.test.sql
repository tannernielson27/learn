-- Free access from the People page (#689, ADR 0021 §7): owner_give_access, owner_give_program,
-- owner_extend_program, owner_revoke_program, owner_revoke_access and owner_list_free_access, all
-- reached only by the service role, each checking its owner again and writing an audit row; and
-- owner_list_people's new is_founder column.
--
-- What is held here:
--   1. Privileges: no API role but service_role can call a new function; every one is security
--      definer; a signed-in teacher and a signed-out visitor are refused.
--   2. A non-owner gets 'not_owner' (or 42501 for the list) and changes nothing.
--   3. Beta and grandfathered: the row is the one redeem_beta_pass (scripts/beta-pass.mjs) writes,
--      granted_by 'owner:<owner>'; an end date ends at the end of that day in Mountain time.
--      'exempt' and every other kind are refused. A workspace with an active grant or a counting
--      subscription is refused. A grant that ran out unrevoked makes way.
--   4. Program: give, extend and revoke go through #664's grant_program_trial, grant_program,
--      extend_program and revoke_program and answer what they answer, with the same rows.
--   5. Revoke by grant id, the list (soonest end first) and the audit rows.
--
-- Replaying the migration is checked outside this file (it is applied twice in a row, then this
-- file runs). Fixture ids of their own (…689…); the closing rollback removes them.
begin;
create extension if not exists pgtap with schema extensions;
select plan(70);

-- ---------------------------------------------------------------------------
-- Cast, as the superuser
-- ---------------------------------------------------------------------------

-- Confirmed addresses: a Program grant finds only a confirmed founder (#692).
insert into auth.users (id, email, aud, role, raw_app_meta_data, raw_user_meta_data,
                        email_confirmed_at) values
  -- Olga is the platform owner.
  ('00000000-0000-0000-0000-0000006890a0', 'olga@grants.test', 'authenticated', 'authenticated',
   '{"provider": "email"}', '{}', now()),
  -- Bea started workspace B; Ted teaches in B too.
  ('00000000-0000-0000-0000-0000006890b1', 'bea@grants.test', 'authenticated', 'authenticated',
   '{"provider": "email"}', '{}', now()),
  ('00000000-0000-0000-0000-0000006890b2', 'ted@grants.test', 'authenticated', 'authenticated',
   '{"provider": "email"}', '{}', now()),
  -- Gus started workspace G (grandfathered later), Sam workspace S (a Stripe subscription), Pia
  -- workspace P (a Program school), Rex workspace R (an expired beta grant nobody revoked).
  ('00000000-0000-0000-0000-0000006890c1', 'gus@grants.test', 'authenticated', 'authenticated',
   '{"provider": "email"}', '{}', now()),
  ('00000000-0000-0000-0000-0000006890d1', 'sam@grants.test', 'authenticated', 'authenticated',
   '{"provider": "email"}', '{}', now()),
  ('00000000-0000-0000-0000-0000006890e1', 'pia@grants.test', 'authenticated', 'authenticated',
   '{"provider": "email"}', '{}', now()),
  ('00000000-0000-0000-0000-0000006890f1', 'rex@grants.test', 'authenticated', 'authenticated',
   '{"provider": "email"}', '{}', now());

insert into public.orgs (id, name, self_registered) values
  ('00000000-0000-0000-0000-000000689f0b', 'Grants B 689', true),
  ('00000000-0000-0000-0000-000000689f0c', 'Grants G 689', true),
  ('00000000-0000-0000-0000-000000689f0d', 'Grants S 689', true),
  ('00000000-0000-0000-0000-000000689f0e', 'Grants P 689', true),
  ('00000000-0000-0000-0000-000000689f0f', 'Grants R 689', true),
  ('00000000-0000-0000-0000-000000689f00', 'Grants Shared 689', false);

update public.profiles set org_id = '00000000-0000-0000-0000-000000689f00', role = 'admin'
 where id = '00000000-0000-0000-0000-0000006890a0';
update public.profiles set org_id = '00000000-0000-0000-0000-000000689f0b', role = 'instructor'
 where id in ('00000000-0000-0000-0000-0000006890b1', '00000000-0000-0000-0000-0000006890b2');
update public.profiles set org_id = '00000000-0000-0000-0000-000000689f0c', role = 'instructor'
 where id = '00000000-0000-0000-0000-0000006890c1';
update public.profiles set org_id = '00000000-0000-0000-0000-000000689f0d', role = 'instructor'
 where id = '00000000-0000-0000-0000-0000006890d1';
update public.profiles set org_id = '00000000-0000-0000-0000-000000689f0e', role = 'instructor'
 where id = '00000000-0000-0000-0000-0000006890e1';
update public.profiles set org_id = '00000000-0000-0000-0000-000000689f0f', role = 'instructor'
 where id = '00000000-0000-0000-0000-0000006890f1';

update public.orgs set founder_id = '00000000-0000-0000-0000-0000006890b1'
 where id = '00000000-0000-0000-0000-000000689f0b';
update public.orgs set founder_id = '00000000-0000-0000-0000-0000006890c1'
 where id = '00000000-0000-0000-0000-000000689f0c';
update public.orgs set founder_id = '00000000-0000-0000-0000-0000006890d1'
 where id = '00000000-0000-0000-0000-000000689f0d';
update public.orgs set founder_id = '00000000-0000-0000-0000-0000006890e1'
 where id = '00000000-0000-0000-0000-000000689f0e';
update public.orgs set founder_id = '00000000-0000-0000-0000-0000006890f1'
 where id = '00000000-0000-0000-0000-000000689f0f';

insert into private.platform_owners (profile_id, note)
values ('00000000-0000-0000-0000-0000006890a0', 'owner 689');

insert into public.access_grants (org_id, kind, reason, granted_by)
values ('00000000-0000-0000-0000-000000689f00', 'exempt', 'shared workspace', 'migration');

insert into public.workspace_billing
  (org_id, stripe_customer_id, stripe_subscription_id, status, price_lookup_key,
   current_period_end, livemode)
select '00000000-0000-0000-0000-000000689f0d', 'cus_689_s', 'sub_689_s', 'active',
       'learn_monthly_v1', now() + interval '20 days', c.livemode
  from private.billing_config c;

-- Rex's beta ran out yesterday and nobody revoked it.
insert into public.access_grants (org_id, kind, reason, granted_by, expires_at)
values ('00000000-0000-0000-0000-000000689f0f', 'beta', 'old tester', 'beta_pass:x',
        now() - interval '1 day');

-- ---------------------------------------------------------------------------
-- 1. Shape and privileges
-- ---------------------------------------------------------------------------

select ok(
  not exists (
    select 1
      from (values ('public.owner_give_access(uuid, uuid, text, text, date)'),
                   ('public.owner_give_program(uuid, text, text, text, integer, date, date, text, text)'),
                   ('public.owner_extend_program(uuid, text, date)'),
                   ('public.owner_revoke_program(uuid, text, text)'),
                   ('public.owner_revoke_access(uuid, uuid, text)'),
                   ('public.owner_list_free_access(uuid)'),
                   ('public.owner_list_people(uuid, text, integer, integer)')) as f(sig)
     cross join (values ('anon'), ('authenticated'), ('public')) as r(role)
     where has_function_privilege(r.role, f.sig, 'execute')
  ),
  'anon, authenticated and public cannot execute any of the functions'
);

select ok(
  (select bool_and(has_function_privilege('service_role', f.sig, 'execute'))
     from (values ('public.owner_give_access(uuid, uuid, text, text, date)'),
                  ('public.owner_give_program(uuid, text, text, text, integer, date, date, text, text)'),
                  ('public.owner_extend_program(uuid, text, date)'),
                  ('public.owner_revoke_program(uuid, text, text)'),
                  ('public.owner_revoke_access(uuid, uuid, text)'),
                  ('public.owner_list_free_access(uuid)'),
                  ('public.owner_list_people(uuid, text, integer, integer)')) as f(sig)),
  'service_role can execute every function'
);

select ok(
  (select bool_and(p.prosecdef) from pg_proc p
    where p.oid in (
      'public.owner_give_access(uuid, uuid, text, text, date)'::regprocedure,
      'public.owner_give_program(uuid, text, text, text, integer, date, date, text, text)'::regprocedure,
      'public.owner_extend_program(uuid, text, date)'::regprocedure,
      'public.owner_revoke_program(uuid, text, text)'::regprocedure,
      'public.owner_revoke_access(uuid, uuid, text)'::regprocedure,
      'public.owner_list_free_access(uuid)'::regprocedure)),
  'every new function is security definer'
);

select ok(
  (select bool_and(p.proconfig @> array['search_path=""']) from pg_proc p
    where p.oid in (
      'public.owner_give_access(uuid, uuid, text, text, date)'::regprocedure,
      'public.owner_give_program(uuid, text, text, text, integer, date, date, text, text)'::regprocedure,
      'public.owner_extend_program(uuid, text, date)'::regprocedure,
      'public.owner_revoke_program(uuid, text, text)'::regprocedure,
      'public.owner_revoke_access(uuid, uuid, text)'::regprocedure,
      'public.owner_list_free_access(uuid)'::regprocedure)),
  'every new function pins an empty search_path'
);

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-0000-0000-0000006890b1", "role": "authenticated"}', true);
select throws_ok(
  $$ select * from public.owner_give_access('00000000-0000-0000-0000-0000006890a0',
       '00000000-0000-0000-0000-000000689f0b', 'beta', 'me', null) $$,
  '42501', null, 'a founder cannot give their own workspace free access'
);
select throws_ok(
  $$ select * from public.owner_give_program('00000000-0000-0000-0000-0000006890a0',
       'bea@grants.test', 'program_trial', 'S', null, null, null, null, null) $$,
  '42501', null, 'a founder cannot give themselves a Program trial'
);
select throws_ok(
  $$ select * from public.owner_revoke_access('00000000-0000-0000-0000-0000006890a0',
       gen_random_uuid(), null) $$,
  '42501', null, 'a teacher cannot revoke a grant'
);
select throws_ok(
  $$ select * from public.owner_list_free_access('00000000-0000-0000-0000-0000006890a0') $$,
  '42501', null, 'a teacher cannot list free access'
);
reset role;

set local role anon;
select throws_ok(
  $$ select * from public.owner_extend_program('00000000-0000-0000-0000-0000006890a0',
       'pia@grants.test', '2030-01-01') $$,
  '42501', null, 'a signed-out visitor cannot extend a Program'
);
select throws_ok(
  $$ select * from public.owner_revoke_program('00000000-0000-0000-0000-0000006890a0',
       'pia@grants.test', null) $$,
  '42501', null, 'a signed-out visitor cannot revoke a Program'
);
reset role;

-- ---------------------------------------------------------------------------
-- 2. Not an owner
-- ---------------------------------------------------------------------------

set local role service_role;

select results_eq(
  $$ select outcome from public.owner_give_access('00000000-0000-0000-0000-0000006890b2',
       '00000000-0000-0000-0000-000000689f0b', 'beta', 'pilot', null) $$,
  $$ values ('not_owner'::text) $$,
  'a teacher named as the owner gets not_owner from give access'
);
select results_eq(
  $$ select outcome from public.owner_give_program('00000000-0000-0000-0000-0000006890b2',
       'bea@grants.test', 'program_trial', 'S', null, null, null, null, null) $$,
  $$ values ('not_owner'::text) $$,
  'and from give a Program'
);
select results_eq(
  $$ select outcome from public.owner_extend_program(null, 'pia@grants.test', '2030-01-01') $$,
  $$ values ('not_owner'::text) $$,
  'no owner at all gets not_owner from extend'
);
select results_eq(
  $$ select outcome from public.owner_revoke_program('00000000-0000-0000-0000-0000006890b2',
       'pia@grants.test', null) $$,
  $$ values ('not_owner'::text) $$,
  'and from revoke a Program'
);
select results_eq(
  $$ select outcome from public.owner_revoke_access('00000000-0000-0000-0000-0000006890b2',
       gen_random_uuid(), null) $$,
  $$ values ('not_owner'::text) $$,
  'and from revoke'
);
select throws_ok(
  $$ select * from public.owner_list_free_access('00000000-0000-0000-0000-0000006890b2') $$,
  '42501', 'not a platform owner', 'the list raises 42501 for a non-owner'
);
reset role;

select is(
  (select count(*)::int from public.access_grants
    where org_id in ('00000000-0000-0000-0000-000000689f0b', '00000000-0000-0000-0000-000000689f0e')),
  0, 'a non-owner changed nothing'
);
select is(
  (select count(*)::int from private.audit_events
    where actor_profile_id = '00000000-0000-0000-0000-0000006890b2'),
  0, 'and nothing was recorded for them'
);

-- ---------------------------------------------------------------------------
-- 3. Give free access: beta and grandfathered
-- ---------------------------------------------------------------------------

set local role service_role;

select results_eq(
  $$ select outcome from public.owner_give_access('00000000-0000-0000-0000-0000006890a0',
       '00000000-0000-0000-0000-000000689f0b', 'exempt', 'shared', null) $$,
  $$ values ('bad_kind'::text) $$,
  'exempt is refused'
);
select results_eq(
  $$ select r.outcome
       from unnest(array['program', 'program_trial', 'semester', 'BETA', '', null]) k,
            public.owner_give_access('00000000-0000-0000-0000-0000006890a0',
              '00000000-0000-0000-0000-000000689f0b', k, 'x', null) r $$,
  $$ values ('bad_kind'::text), ('bad_kind'), ('bad_kind'), ('bad_kind'), ('bad_kind'),
            ('bad_kind') $$,
  'only beta and grandfathered are given here'
);
select results_eq(
  $$ select a.outcome
       from unnest(array[null, '   ', repeat('x', 501)]) r,
            public.owner_give_access('00000000-0000-0000-0000-0000006890a0',
              '00000000-0000-0000-0000-000000689f0b', 'beta', r, null) a $$,
  $$ values ('bad_reason'::text), ('bad_reason'), ('bad_reason') $$,
  'a reason of 1 to 500 characters is required'
);
select results_eq(
  $$ select outcome from public.owner_give_access('00000000-0000-0000-0000-0000006890a0',
       '00000000-0000-0000-0000-000000689f0b', 'beta', 'pilot', current_date - 2) $$,
  $$ values ('bad_dates'::text) $$,
  'an end date already past is refused'
);
select results_eq(
  $$ select outcome from public.owner_give_access('00000000-0000-0000-0000-0000006890a0',
       '00000000-0000-0000-0000-000000689fff', 'beta', 'pilot', null) $$,
  $$ values ('not_found'::text) $$,
  'an unknown workspace is not_found'
);
select results_eq(
  $$ select outcome from public.owner_give_access('00000000-0000-0000-0000-0000006890a0',
       '00000000-0000-0000-0000-000000689f00', 'beta', 'pilot', null) $$,
  $$ values ('has_access'::text) $$,
  'a workspace with an active grant (the shared one, exempt) is refused'
);
select results_eq(
  $$ select outcome from public.owner_give_access('00000000-0000-0000-0000-0000006890a0',
       '00000000-0000-0000-0000-000000689f0d', 'grandfathered', 'pilot', null) $$,
  $$ values ('paid_plan'::text) $$,
  'a workspace with a counting subscription is refused'
);

select results_eq(
  $$ select outcome, expires_at from public.owner_give_access(
       '00000000-0000-0000-0000-0000006890a0', '00000000-0000-0000-0000-000000689f0b', 'beta',
       '  Spring pilot  ', null) $$,
  $$ values ('granted'::text, null::timestamptz) $$,
  'beta with no end date is granted, open-ended'
);
reset role;

-- The row is redeem_beta_pass's (20261028000000), but granted by the owner.
select results_eq(
  $$ select kind, plan, teacher_cap, source_ref, starts_on, reason, granted_by, expires_at,
            revoked_at
       from public.access_grants
      where org_id = '00000000-0000-0000-0000-000000689f0b' $$,
  $$ values ('beta'::text, null::text, null::integer, null::text, null::date, 'Spring pilot'::text,
             'owner:00000000-0000-0000-0000-0000006890a0'::text, null::timestamptz,
             null::timestamptz) $$,
  'the beta row has the columns a beta pass writes, granted_by owner:<owner>'
);
select ok(
  private.org_has_access('00000000-0000-0000-0000-000000689f0b'),
  'the workspace has access'
);
select results_eq(
  $$ select plan, teacher_cap, source from private.org_plan('00000000-0000-0000-0000-000000689f0b') $$,
  $$ values ('legacy'::text, 10, 'beta'::text) $$,
  'and keeps 10 teachers, as a beta pass does'
);

set local role service_role;
select results_eq(
  $$ select outcome from public.owner_give_access('00000000-0000-0000-0000-0000006890a0',
       '00000000-0000-0000-0000-000000689f0b', 'grandfathered', 'again', null) $$,
  $$ values ('has_access'::text) $$,
  'a second grant to the same workspace is refused'
);
select results_eq(
  $$ select outcome, expires_at from public.owner_give_access(
       '00000000-0000-0000-0000-0000006890a0', '00000000-0000-0000-0000-000000689f0c',
       'grandfathered', 'Early teacher', '2031-03-31') $$,
  $$ values ('granted'::text, '2031-04-01 06:00:00+00'::timestamptz) $$,
  'grandfathered with an end date ends at the end of that day in Mountain time'
);
select results_eq(
  $$ select outcome from public.owner_give_access('00000000-0000-0000-0000-0000006890a0',
       '00000000-0000-0000-0000-000000689f0f', 'beta', 'Back again', null) $$,
  $$ values ('granted'::text) $$,
  'a beta that ran out unrevoked makes way for a new one'
);
reset role;

select results_eq(
  $$ select count(*)::int, count(*) filter (where revoked_at is null)::int
       from public.access_grants where org_id = '00000000-0000-0000-0000-000000689f0f' $$,
  $$ values (2, 1) $$,
  'the expired grant was closed, the new one is open'
);
select ok(
  (select revoked_at <= now() - interval '23 hours' from public.access_grants
    where org_id = '00000000-0000-0000-0000-000000689f0f' and reason = 'old tester'),
  'closed at its own end, not now'
);
select is(
  (select count(*)::int from public.access_grants where kind = 'exempt'
    and granted_by like 'owner:%' and org_id::text like '%689%'),
  0, 'no exempt grant was ever written'
);

-- ---------------------------------------------------------------------------
-- 4. Program, through #664's functions
-- ---------------------------------------------------------------------------

set local role service_role;
select results_eq(
  $$ select outcome from public.owner_give_program('00000000-0000-0000-0000-0000006890a0',
       'pia@grants.test', 'semester', 'S', null, null, null, null, null) $$,
  $$ values ('bad_kind'::text) $$,
  'give a Program refuses a kind other than program_trial and program'
);
select results_eq(
  $$ select outcome from public.owner_give_program('00000000-0000-0000-0000-0000006890a0',
       'pia@grants.test', 'exempt', 'S', null, null, null, null, null) $$,
  $$ values ('bad_kind'::text) $$,
  'and refuses exempt'
);
select results_eq(
  $$ select outcome from public.owner_give_program('00000000-0000-0000-0000-0000006890a0',
       'ted@grants.test', 'program_trial', 'S', null, null, null, null, null) $$,
  $$ values ('unknown_founder'::text) $$,
  'a teacher who did not start the workspace is #664''s unknown_founder'
);
select results_eq(
  $$ select outcome from public.owner_give_program('00000000-0000-0000-0000-0000006890a0',
       'pia@grants.test', 'program_trial', 'Q', null, null, null, null, null) $$,
  $$ values ('bad_band'::text) $$,
  'a bad band is #664''s bad_band'
);
select results_eq(
  $$ select outcome from public.owner_give_program('00000000-0000-0000-0000-0000006890a0',
       'sam@grants.test', 'program_trial', 'S', null, null, null, null, null) $$,
  $$ values ('paid_plan'::text) $$,
  'a workspace with a counting subscription is refused, as the script stops'
);
select results_eq(
  $$ select outcome, expires_at > now() + interval '29 days' from public.owner_give_program(
       '00000000-0000-0000-0000-0000006890a0', ' Pia@Grants.TEST ', 'program_trial', 'm', null,
       null, null, null, 'Spring pilot') $$,
  $$ values ('granted'::text, true) $$,
  'a Program trial is granted for 30 days'
);
reset role;

select results_eq(
  $$ select kind, plan, teacher_cap, reason, granted_by from public.access_grants
      where org_id = '00000000-0000-0000-0000-000000689f0e' and kind = 'program_trial' $$,
  $$ values ('program_trial'::text, 'program'::text, 40, 'Spring pilot'::text,
             'program:owner:00000000-0000-0000-0000-0000006890a0'::text) $$,
  'the trial row is grant_program_trial''s, made by owner:<owner>'
);

set local role service_role;
select results_eq(
  $$ select outcome from public.owner_give_program('00000000-0000-0000-0000-0000006890a0',
       'pia@grants.test', 'program_trial', 'S', null, null, null, null, null) $$,
  $$ values ('trial_used'::text) $$,
  'a second trial is #664''s trial_used'
);
select results_eq(
  $$ select outcome from public.owner_give_program('00000000-0000-0000-0000-0000006890a0',
       'pia@grants.test', 'program', 'L', null, '2026-01-01', '2031-08-31', '   ', null) $$,
  $$ values ('bad_ref'::text) $$,
  'a contract with no reference is refused with an answer, not an error'
);
select results_eq(
  $$ select outcome from public.owner_give_program('00000000-0000-0000-0000-0000006890a0',
       'pia@grants.test', 'program', 'L', null, '2031-09-01', '2031-08-31', 'INV-689', null) $$,
  $$ values ('bad_dates'::text) $$,
  'an end before the start is #664''s bad_dates'
);
select results_eq(
  $$ select outcome, expires_at from public.owner_give_program(
       '00000000-0000-0000-0000-0000006890a0', 'pia@grants.test', 'program', 'L', null,
       '2026-01-01', '2031-08-31', 'INV-689', 'Signed') $$,
  $$ values ('granted'::text, '2031-09-01 06:00:00+00'::timestamptz) $$,
  'a contract is granted to the end of its last day in Mountain time'
);
select results_eq(
  $$ select outcome from public.owner_give_program('00000000-0000-0000-0000-0000006890a0',
       'pia@grants.test', 'program', 'L', null, null, '2032-08-31', 'INV-689b', null) $$,
  $$ values ('has_program'::text) $$,
  'a second contract is #664''s has_program'
);
reset role;

select results_eq(
  $$ select kind, teacher_cap, starts_on, source_ref, granted_by, revoked_at is null
       from public.access_grants
      where org_id = '00000000-0000-0000-0000-000000689f0e' order by created_at, kind $$,
  $$ values ('program'::text, 80, '2026-01-01'::date, 'INV-689'::text,
             'program:owner:00000000-0000-0000-0000-0000006890a0'::text, true),
            ('program_trial', 40, null, null,
             'program:owner:00000000-0000-0000-0000-0000006890a0', false) $$,
  'the contract replaced the trial, exactly as grant_program does'
);

set local role service_role;
select results_eq(
  $$ select outcome from public.owner_extend_program('00000000-0000-0000-0000-0000006890a0',
       'pia@grants.test', '2020-01-01') $$,
  $$ values ('bad_dates'::text) $$,
  'extend answers #664''s bad_dates'
);
select results_eq(
  $$ select outcome from public.owner_extend_program('00000000-0000-0000-0000-0000006890a0',
       'bea@grants.test', '2032-01-01') $$,
  $$ values ('no_program'::text) $$,
  'and no_program for a workspace with no contract'
);
select results_eq(
  $$ select outcome, expires_at from public.owner_extend_program(
       '00000000-0000-0000-0000-0000006890a0', 'pia@grants.test', '2032-08-31') $$,
  $$ values ('extended'::text, '2032-09-01 06:00:00+00'::timestamptz) $$,
  'extend moves the contract''s end, as extend_program does'
);
select results_eq(
  $$ select outcome from public.owner_revoke_program('00000000-0000-0000-0000-0000006890a0',
       'ted@grants.test', null) $$,
  $$ values ('unknown_founder'::text) $$,
  'revoke answers #664''s unknown_founder'
);
reset role;

select is(
  (select expires_at from public.access_grants
    where org_id = '00000000-0000-0000-0000-000000689f0e' and kind = 'program'),
  '2032-09-01 06:00:00+00'::timestamptz, 'the contract row carries the new end'
);

-- ---------------------------------------------------------------------------
-- 5. The list, revoking, and the audit rows
-- ---------------------------------------------------------------------------

set local role service_role;
select results_eq(
  $$ select workspace_name, founder_email, kind, granted_by, reason
       from public.owner_list_free_access('00000000-0000-0000-0000-0000006890a0')
      where workspace_name like '% 689' $$,
  $$ values ('Grants G 689'::text, 'gus@grants.test'::text, 'grandfathered'::text,
             'owner:00000000-0000-0000-0000-0000006890a0'::text, 'Early teacher'::text),
            ('Grants P 689', 'pia@grants.test', 'program',
             'program:owner:00000000-0000-0000-0000-0000006890a0', 'Signed'),
            ('Grants B 689', 'bea@grants.test', 'beta',
             'owner:00000000-0000-0000-0000-0000006890a0', 'Spring pilot'),
            ('Grants R 689', 'rex@grants.test', 'beta',
             'owner:00000000-0000-0000-0000-0000006890a0', 'Back again'),
            ('Grants Shared 689', null, 'exempt', 'migration', 'shared workspace') $$,
  'the list has every active grant, soonest end first, open-ended last; nothing ended or revoked'
);
select results_eq(
  $$ select contract_ref, teacher_cap, founder_profile_id
       from public.owner_list_free_access('00000000-0000-0000-0000-0000006890a0')
      where workspace_name = 'Grants P 689' $$,
  $$ values ('INV-689'::text, 80, '00000000-0000-0000-0000-0000006890e1'::uuid) $$,
  'a contract''s row carries its reference, cap and founder'
);

select results_eq(
  $$ select outcome from public.owner_revoke_access('00000000-0000-0000-0000-0000006890a0',
       '00000000-0000-0000-0000-000000000000', null) $$,
  $$ values ('not_found'::text) $$,
  'an unknown grant is not_found'
);
select results_eq(
  $$ select r.outcome from public.owner_list_free_access('00000000-0000-0000-0000-0000006890a0') l,
       public.owner_revoke_access('00000000-0000-0000-0000-0000006890a0', l.grant_id, null) r
      where l.workspace_name = 'Grants Shared 689' $$,
  $$ values ('shared'::text) $$,
  'the shared workspace''s exempt grant is never revoked here'
);
select results_eq(
  $$ select r.outcome, r.founder_profile_id
       from public.owner_list_free_access('00000000-0000-0000-0000-0000006890a0') l,
       public.owner_revoke_access('00000000-0000-0000-0000-0000006890a0', l.grant_id, null) r
      where l.workspace_name = 'Grants P 689' $$,
  $$ values ('program'::text, '00000000-0000-0000-0000-0000006890e1'::uuid) $$,
  'a Program grant answers program: it is revoked through revoke_program'
);
reset role;
select is(
  (select count(*)::int from public.access_grants
    where org_id = '00000000-0000-0000-0000-000000689f0e' and revoked_at is null),
  1, 'which revoked nothing'
);

set local role service_role;
select results_eq(
  $$ select r.outcome, r.kind, r.org_id, r.founder_profile_id
       from public.owner_list_free_access('00000000-0000-0000-0000-0000006890a0') l,
       public.owner_revoke_access('00000000-0000-0000-0000-0000006890a0', l.grant_id,
                                  'Pilot over') r
      where l.workspace_name = 'Grants B 689' $$,
  $$ values ('revoked'::text, 'beta'::text, '00000000-0000-0000-0000-000000689f0b'::uuid,
             '00000000-0000-0000-0000-0000006890b1'::uuid) $$,
  'a beta grant is revoked, with its workspace and founder for the email'
);
select results_eq(
  $$ select outcome from public.owner_revoke_access('00000000-0000-0000-0000-0000006890a0',
       (select g.id from public.access_grants g
         where g.org_id = '00000000-0000-0000-0000-000000689f0b'), null) $$,
  $$ values ('already_ended'::text) $$,
  'revoking it again is already_ended'
);
select results_eq(
  $$ select outcome, grants_revoked from public.owner_revoke_program(
       '00000000-0000-0000-0000-0000006890a0', 'pia@grants.test', 'Contract ended') $$,
  $$ values ('revoked'::text, 1) $$,
  'revoke a Program answers revoke_program''s count'
);
select results_eq(
  $$ select outcome, grants_revoked from public.owner_revoke_program(
       '00000000-0000-0000-0000-0000006890a0', 'pia@grants.test', null) $$,
  $$ values ('revoked'::text, 0) $$,
  'and 0 the second time, as revoke_program does'
);
reset role;

select results_eq(
  $$ select count(*)::int, count(*) filter (where revoked_at is not null)::int
       from public.access_grants where org_id = '00000000-0000-0000-0000-000000689f0e' $$,
  $$ values (2, 2) $$,
  'every Program grant is revoked and none deleted'
);
select ok(
  (select revoked_at is not null from public.access_grants
    where org_id = '00000000-0000-0000-0000-000000689f0b'),
  'the revoked beta row stays, revoked'
);
select ok(
  not private.org_has_access('00000000-0000-0000-0000-000000689f0b'),
  'and the workspace no longer has access'
);

select results_eq(
  $$ select action, actor_kind, subject_profile_id, subject_org_id, detail ->> 'kind'
       from private.audit_events
      where actor_profile_id = '00000000-0000-0000-0000-0000006890a0'
      order by id $$,
  $$ values
     ('owner_give_access'::text, 'owner'::text, '00000000-0000-0000-0000-0000006890b1'::uuid,
      '00000000-0000-0000-0000-000000689f0b'::uuid, 'beta'::text),
     ('owner_give_access', 'owner', '00000000-0000-0000-0000-0000006890c1',
      '00000000-0000-0000-0000-000000689f0c', 'grandfathered'),
     ('owner_give_access', 'owner', '00000000-0000-0000-0000-0000006890f1',
      '00000000-0000-0000-0000-000000689f0f', 'beta'),
     ('owner_give_program', 'owner', '00000000-0000-0000-0000-0000006890e1',
      '00000000-0000-0000-0000-000000689f0e', 'program_trial'),
     ('owner_give_program', 'owner', '00000000-0000-0000-0000-0000006890e1',
      '00000000-0000-0000-0000-000000689f0e', 'program'),
     ('owner_extend_program', 'owner', '00000000-0000-0000-0000-0000006890e1',
      '00000000-0000-0000-0000-000000689f0e', 'program'),
     ('owner_revoke_access', 'owner', '00000000-0000-0000-0000-0000006890b1',
      '00000000-0000-0000-0000-000000689f0b', 'beta'),
     ('owner_revoke_program', 'owner', '00000000-0000-0000-0000-0000006890e1',
      '00000000-0000-0000-0000-000000689f0e', 'program') $$,
  'one audit row per change, and none for a refusal or a revoke that closed nothing'
);
select results_eq(
  $$ select detail ->> 'reason', detail ? 'grant_id'
       from private.audit_events
      where actor_profile_id = '00000000-0000-0000-0000-0000006890a0'
        and action in ('owner_revoke_access', 'owner_revoke_program')
      order by id $$,
  $$ values ('Pilot over'::text, true), ('Contract ended', false) $$,
  'a revoke records its reason'
);
select ok(
  not exists (
    select 1 from private.audit_events
     where actor_profile_id = '00000000-0000-0000-0000-0000006890a0'
       and detail::text like '%@%'
  ),
  'no audit row holds an address'
);

-- ---------------------------------------------------------------------------
-- owner_list_people: is_founder
-- ---------------------------------------------------------------------------

set local role service_role;
select results_eq(
  $$ select email, is_founder
       from public.owner_list_people('00000000-0000-0000-0000-0000006890a0', 'grants.test', 200, 0)
      where email in ('bea@grants.test', 'ted@grants.test', 'olga@grants.test')
      order by email $$,
  $$ values ('bea@grants.test'::text, true), ('olga@grants.test', false),
            ('ted@grants.test', false) $$,
  'the People list says who started their workspace'
);
reset role;

select * from finish();
rollback;
