-- Plans and teacher caps (#659, milestone S17: Plans, ADR 0020). Billing enforcement stays off;
-- nothing here changes what a workspace without a plan may do.
--
-- What is held here:
--   1. Structure and privileges: the new grant kinds and their plan and cap; source_ref is
--      unique; teachers read plan and teacher_cap, never source_ref; billing_prices is no
--      client's and holds the six keys; org_plan is the owner's.
--   2. org_plan's precedence, one step at a time on one workspace: program > program_trial >
--      subscription > semester > exempt/grandfathered/beta > none. A revoked or expired grant and
--      a subscription in the other livemode or a lapsed status do not count.
--   3. Caps: Individual 1, Team 5, a Program band, an explicit XL cap; legacy grants, no plan and
--      an unknown price lookup key keep 10.
--   4. Invitations: refused at the cap with today's code, allowed below it; accepting is refused
--      at the cap.
--   5. workspace_access(): plan, teacher_cap and grant_ends_at, appended.
--
-- Runs with `pnpm test:db`. Fixture ids of its own (…659…); the closing rollback removes them.
begin;
create extension if not exists pgtap with schema extensions;
select plan(53);

-- ---------------------------------------------------------------------------
-- Cast, as the superuser
-- ---------------------------------------------------------------------------

-- Founders 001-008, Team's teachers 031-033, the unknown key's teachers 041-044, and three
-- accounts with no role who accept invitations (101-103).
insert into auth.users (id, email, aud, role, raw_app_meta_data, raw_user_meta_data)
select ('00000000-0000-0000-0000-000000659' || n)::uuid, 'u' || n || '@plans.test',
       'authenticated', 'authenticated', '{"provider": "email"}', '{}'
  from unnest(array['001', '002', '003', '004', '005', '006', '007', '008',
                    '031', '032', '033', '041', '042', '043', '044',
                    '101', '102', '103']) as n;

insert into public.orgs (id, name, self_registered) values
  -- The ladder: every source at once, taken away one by one.
  ('00000000-0000-0000-0000-000000659f01', 'Ladder 659', true),
  ('00000000-0000-0000-0000-000000659f02', 'Individual 659', true),
  ('00000000-0000-0000-0000-000000659f03', 'Team 659', true),
  ('00000000-0000-0000-0000-000000659f04', 'Unknown key 659', true),
  ('00000000-0000-0000-0000-000000659f05', 'Beta 659', true),
  ('00000000-0000-0000-0000-000000659f06', 'No plan 659', true),
  ('00000000-0000-0000-0000-000000659f07', 'Program XL 659', true),
  ('00000000-0000-0000-0000-000000659f08', 'Live mode 659', true);

update public.profiles p
   set org_id = ('00000000-0000-0000-0000-000000659f' || right(p.id::text, 2))::uuid,
       role = 'instructor'
 where p.id::text like '00000000-0000-0000-0000-00000065900_';
update public.profiles set org_id = '00000000-0000-0000-0000-000000659f03', role = 'instructor'
 where id::text like '00000000-0000-0000-0000-00000065903_';
update public.profiles set org_id = '00000000-0000-0000-0000-000000659f04', role = 'instructor'
 where id::text like '00000000-0000-0000-0000-00000065904_';
update public.orgs o
   set founder_id = ('00000000-0000-0000-0000-0000006590' || right(o.id::text, 2))::uuid
 where o.id::text like '00000000-0000-0000-0000-000000659f__';

insert into public.workspace_billing
  (org_id, stripe_customer_id, stripe_subscription_id, status, price_lookup_key,
   current_period_end, livemode)
values
  ('00000000-0000-0000-0000-000000659f01', 'cus_659_1', 'sub_659_1', 'active',
   'learn_individual_annual_v1', '2027-12-01 00:00:00+00', false),
  ('00000000-0000-0000-0000-000000659f02', 'cus_659_2', 'sub_659_2', 'active',
   'learn_individual_monthly_v1', '2027-01-01 00:00:00+00', false),
  ('00000000-0000-0000-0000-000000659f03', 'cus_659_3', 'sub_659_3', 'trialing',
   'learn_monthly_v1', '2027-01-01 00:00:00+00', false),
  ('00000000-0000-0000-0000-000000659f04', 'cus_659_4', 'sub_659_4', 'active',
   'learn_stray_price_v9', '2027-01-01 00:00:00+00', false),
  -- The other mode's subscription grants nothing, plan included.
  ('00000000-0000-0000-0000-000000659f08', 'cus_659_8', 'sub_659_8', 'active',
   'learn_individual_monthly_v1', '2027-01-01 00:00:00+00', true);

insert into public.access_grants
  (org_id, kind, plan, teacher_cap, expires_at, granted_by, source_ref)
values
  ('00000000-0000-0000-0000-000000659f01', 'program', 'program', 15, '2027-06-01 00:00:00+00',
   'owner', 'contract_659_1'),
  ('00000000-0000-0000-0000-000000659f01', 'program_trial', 'program', 40,
   '2027-01-15 00:00:00+00', 'owner', null),
  ('00000000-0000-0000-0000-000000659f01', 'semester', 'team', 5, '2027-05-01 00:00:00+00',
   'checkout', 'cs_659_1'),
  ('00000000-0000-0000-0000-000000659f01', 'grandfathered', null, null, null, 'migration', null),
  ('00000000-0000-0000-0000-000000659f05', 'beta', null, null, null, 'beta_pass:659', null),
  ('00000000-0000-0000-0000-000000659f07', 'program', 'program', 120, '2027-08-01 00:00:00+00',
   'owner', 'contract_659_7');

-- Every invitation made here, by a name, with its raw token.
create temporary table made (
  name text primary key,
  status text,
  invite_id uuid,
  token text,
  expires_at timestamptz
);

create function pg_temp.cap(p_org uuid) returns text
language sql as $$
  select row(p.plan, p.teacher_cap, p.source, p.ends_at)::text from private.org_plan(p_org) p;
$$;

-- ---------------------------------------------------------------------------
-- 1. Structure and privileges
-- ---------------------------------------------------------------------------

select ok(
  (select relrowsecurity from pg_class where oid = 'private.billing_prices'::regclass),
  'RLS is on for billing_prices'
);

select ok(
  (select bool_and(not has_table_privilege(r, 'private.billing_prices', 'SELECT')
                   and not has_table_privilege(r, 'private.billing_prices', 'INSERT')
                   and not has_table_privilege(r, 'private.billing_prices', 'UPDATE')
                   and not has_table_privilege(r, 'private.billing_prices', 'DELETE'))
     from unnest(array['anon', 'authenticated', 'service_role']) as r),
  'billing_prices is read and written by no client'
);

select results_eq(
  $$ select lookup_key, plan, cadence, teacher_cap from private.billing_prices
      order by lookup_key $$,
  $$ values ('learn_individual_annual_v1', 'individual', 'year', 1),
            ('learn_individual_monthly_v1', 'individual', 'month', 1),
            ('learn_individual_semester_v1', 'individual', 'semester', 1),
            ('learn_monthly_v1', 'team', 'month', 5),
            ('learn_team_annual_v1', 'team', 'year', 5),
            ('learn_team_semester_v1', 'team', 'semester', 5) $$,
  'billing_prices holds the six lookup keys: Individual 1 teacher, Team 5'
);

select ok(
  (select bool_and(not has_function_privilege(r, 'private.org_plan(uuid)', 'execute'))
     from unnest(array['anon', 'authenticated', 'service_role']) as r),
  'org_plan is the owner''s'
);

select ok(
  has_column_privilege('authenticated', 'public.access_grants', 'plan', 'SELECT')
  and has_column_privilege('authenticated', 'public.access_grants', 'teacher_cap', 'SELECT')
  and not has_column_privilege('authenticated', 'public.access_grants', 'source_ref', 'SELECT')
  and not has_column_privilege('authenticated', 'public.access_grants', 'reason', 'SELECT')
  and not has_column_privilege('authenticated', 'public.access_grants', 'granted_by', 'SELECT')
  and not has_any_column_privilege('anon', 'public.access_grants', 'SELECT'),
  'a signed-in user may read a grant''s plan and cap, never its source_ref, reason or granter'
);

select throws_ok(
  $$ insert into public.access_grants (org_id, kind, plan, teacher_cap, granted_by, source_ref)
     values ('00000000-0000-0000-0000-000000659f06', 'semester', 'team', 5, 'checkout',
             'cs_659_1') $$,
  '23505', null,
  'a source_ref is used by one grant only'
);

select lives_ok(
  $$ insert into public.access_grants (org_id, kind, plan, teacher_cap, granted_by,
                                       revoked_at)
     values ('00000000-0000-0000-0000-000000659f06', 'program_trial', 'program', 15, 'owner',
             now()),
            ('00000000-0000-0000-0000-000000659f06', 'program_trial', 'program', 15, 'owner',
             now()) $$,
  'grants without a source_ref do not collide on it'
);

select throws_ok(
  $$ insert into public.access_grants (org_id, kind, plan, teacher_cap, granted_by)
     values ('00000000-0000-0000-0000-000000659f01', 'semester', 'team', 5, 'checkout') $$,
  '23505', null,
  'still at most one unrevoked grant per workspace and kind'
);

select throws_ok(
  $$ insert into public.access_grants (org_id, kind, granted_by)
     values ('00000000-0000-0000-0000-000000659f06', 'lifetime', 'owner') $$,
  '23514', null,
  'a grant kind is one the database knows'
);

select throws_ok(
  $$ insert into public.access_grants (org_id, kind, granted_by)
     values ('00000000-0000-0000-0000-000000659f06', 'semester', 'checkout') $$,
  '23514', null,
  'a semester grant names its plan and cap'
);

select throws_ok(
  $$ insert into public.access_grants (org_id, kind, plan, teacher_cap, granted_by)
     values ('00000000-0000-0000-0000-000000659f06', 'program', 'team', 15, 'owner') $$,
  '23514', null,
  'a program grant is on the program plan'
);

select throws_ok(
  $$ insert into public.access_grants (org_id, kind, plan, teacher_cap, granted_by)
     values ('00000000-0000-0000-0000-000000659f06', 'program', 'program', 501, 'owner') $$,
  '23514', null,
  'a teacher cap is at most 500'
);

select throws_ok(
  $$ insert into public.access_grants (org_id, kind, plan, teacher_cap, granted_by)
     values ('00000000-0000-0000-0000-000000659f06', 'program', 'program', 0, 'owner') $$,
  '23514', null,
  'a teacher cap is at least 1'
);

select throws_ok(
  $$ insert into public.access_grants (org_id, kind, plan, teacher_cap, granted_by)
     values ('00000000-0000-0000-0000-000000659f06', 'beta', 'team', 5, 'owner') $$,
  '23514', null,
  'a legacy grant has no plan and no cap'
);

-- ---------------------------------------------------------------------------
-- 2. Precedence, on the ladder
-- ---------------------------------------------------------------------------

select is(
  pg_temp.cap('00000000-0000-0000-0000-000000659f01'),
  row('program', 15, 'program', '2027-06-01 00:00:00+00'::timestamptz)::text,
  'a program grant wins over everything: band S, 15 teachers'
);

update public.access_grants set revoked_at = now()
 where org_id = '00000000-0000-0000-0000-000000659f01' and kind = 'program';
select is(
  pg_temp.cap('00000000-0000-0000-0000-000000659f01'),
  row('program', 40, 'program_trial', '2027-01-15 00:00:00+00'::timestamptz)::text,
  'revoked, the program grant does not count; the program trial wins: band M, 40 teachers'
);

update public.access_grants set expires_at = now() - interval '1 minute'
 where org_id = '00000000-0000-0000-0000-000000659f01' and kind = 'program_trial';
select is(
  pg_temp.cap('00000000-0000-0000-0000-000000659f01'),
  row('individual', 1, 'subscription', '2027-12-01 00:00:00+00'::timestamptz)::text,
  'expired, the program trial does not count; the subscription wins over a semester pass'
);

update public.workspace_billing set status = 'past_due'
 where org_id = '00000000-0000-0000-0000-000000659f01';
select is(
  pg_temp.cap('00000000-0000-0000-0000-000000659f01'),
  row('individual', 1, 'subscription', '2027-12-01 00:00:00+00'::timestamptz)::text,
  'a subscription past due still counts'
);

update public.workspace_billing set status = 'canceled'
 where org_id = '00000000-0000-0000-0000-000000659f01';
select is(
  pg_temp.cap('00000000-0000-0000-0000-000000659f01'),
  row('team', 5, 'semester', '2027-05-01 00:00:00+00'::timestamptz)::text,
  'a cancelled subscription does not count; the semester pass wins over a legacy grant'
);

update public.access_grants set revoked_at = now()
 where org_id = '00000000-0000-0000-0000-000000659f01' and kind = 'semester';
select is(
  pg_temp.cap('00000000-0000-0000-0000-000000659f01'),
  row('legacy', 10, 'grandfathered', null::timestamptz)::text,
  'a grandfathered workspace keeps 10'
);

update public.access_grants set revoked_at = now()
 where org_id = '00000000-0000-0000-0000-000000659f01' and kind = 'grandfathered';
select is(
  pg_temp.cap('00000000-0000-0000-0000-000000659f01'),
  row(null::text, 10, 'none', null::timestamptz)::text,
  'with nothing that counts: no plan, 10 teachers'
);

-- ---------------------------------------------------------------------------
-- 3. Caps
-- ---------------------------------------------------------------------------

select is(
  pg_temp.cap('00000000-0000-0000-0000-000000659f02'),
  row('individual', 1, 'subscription', '2027-01-01 00:00:00+00'::timestamptz)::text,
  'Individual: 1 teacher'
);

select is(
  pg_temp.cap('00000000-0000-0000-0000-000000659f03'),
  row('team', 5, 'subscription', '2027-01-01 00:00:00+00'::timestamptz)::text,
  'Team, on the existing monthly price, in its trial: 5 teachers'
);

select is(
  pg_temp.cap('00000000-0000-0000-0000-000000659f04'),
  row(null::text, 10, 'subscription', '2027-01-01 00:00:00+00'::timestamptz)::text,
  'a price lookup key the database does not know keeps 10, so a stray price shrinks nothing'
);

select is(
  pg_temp.cap('00000000-0000-0000-0000-000000659f05'),
  row('legacy', 10, 'beta', null::timestamptz)::text,
  'a beta workspace keeps 10'
);

select is(
  pg_temp.cap('00000000-0000-0000-0000-000000659f06'),
  row(null::text, 10, 'none', null::timestamptz)::text,
  'a workspace with no plan keeps 10 (its revoked trials do not count)'
);

select is(
  pg_temp.cap('00000000-0000-0000-0000-000000659f07'),
  row('program', 120, 'program', '2027-08-01 00:00:00+00'::timestamptz)::text,
  'a Program XL contract has its own cap'
);

select is(
  pg_temp.cap('00000000-0000-0000-0000-000000659f08'),
  row(null::text, 10, 'none', null::timestamptz)::text,
  'a subscription in the other Stripe mode does not count'
);

select is(
  pg_temp.cap('00000000-0000-0000-0000-000000659fff'),
  row(null::text, 10, 'none', null::timestamptz)::text,
  'a workspace that does not exist answers no plan and 10'
);

insert into public.access_grants (org_id, kind, granted_by) values
  ('00000000-0000-0000-0000-000000659f06', 'exempt', 'migration');
select is(
  pg_temp.cap('00000000-0000-0000-0000-000000659f06'),
  row('legacy', 10, 'exempt', null::timestamptz)::text,
  'an exempt workspace keeps 10'
);

-- ---------------------------------------------------------------------------
-- 4. Invitations at the cap
-- ---------------------------------------------------------------------------

select is(
  (select status from public.create_org_invite(
     '00000000-0000-0000-0000-000000659002', 'second@plans.test')),
  'members_full',
  'Individual: the founder alone fills it, so no invitation is made'
);

select is(
  (select count(*)::int from public.profiles
    where org_id = '00000000-0000-0000-0000-000000659f03' and role = 'instructor'),
  4,
  'control: Team has four teachers'
);

insert into made
  select 'team-1', c.* from public.create_org_invite(
    '00000000-0000-0000-0000-000000659003', 'u101@plans.test') as c;
insert into made
  select 'team-2', c.* from public.create_org_invite(
    '00000000-0000-0000-0000-000000659003', 'u102@plans.test') as c;

select is(
  (select array_agg(status order by name) from made where name like 'team-%'),
  array['created', 'created'],
  'Team below its cap: invitations are made (pending ones counted as today)'
);

select is(
  public.accept_org_invite('00000000-0000-0000-0000-000000659101',
    (select token from made where name = 'team-1')),
  'accepted',
  'a fifth teacher joins Team'
);

select is(
  (select status from public.create_org_invite(
     '00000000-0000-0000-0000-000000659003', 'sixth@plans.test')),
  'members_full',
  'Team at 5: no new invitation, with today''s refusal'
);

select is(
  public.accept_org_invite('00000000-0000-0000-0000-000000659102',
    (select token from made where name = 'team-2')),
  'members_full',
  'Team at 5: an invitation made earlier cannot take a sixth seat'
);

select is(
  (select row(p.org_id, p.role)::text from public.profiles p
    where p.id = '00000000-0000-0000-0000-000000659102'),
  row(null::uuid, null::public.org_role)::text,
  'and the account it was for is unchanged'
);

select is(
  (select status from public.create_org_invite(
     '00000000-0000-0000-0000-000000659004', 'u103@plans.test')),
  'created',
  'an unknown price key with five teachers still invites a sixth (cap 10)'
);

select is(
  (select count(*)::int from public.profiles
    where org_id = '00000000-0000-0000-0000-000000659f03' and role = 'instructor'),
  5,
  'nobody is removed for being at the cap'
);

-- Over the cap (Team at 5, the price moved to Individual): nobody removed, no invitation made.
update public.workspace_billing set price_lookup_key = 'learn_individual_monthly_v1'
 where org_id = '00000000-0000-0000-0000-000000659f03';
select is(
  (select status from public.create_org_invite(
     '00000000-0000-0000-0000-000000659031', 'over@plans.test')),
  'members_full',
  'over the cap: invitations are refused'
);
select is(
  (select count(*)::int from public.profiles
    where org_id = '00000000-0000-0000-0000-000000659f03' and role = 'instructor'),
  5,
  'and nobody is removed for being over it'
);
update public.workspace_billing set price_lookup_key = 'learn_monthly_v1'
 where org_id = '00000000-0000-0000-0000-000000659f03';

-- ---------------------------------------------------------------------------
-- 5. Reading, as teachers
-- ---------------------------------------------------------------------------

set local role authenticated;

-- A teacher of Team, who did not found it.
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000659031","role":"authenticated"}', true);

select is(
  (select row(has_access, source, grant_kind, status, is_founder, plan, teacher_cap,
              grant_ends_at)::text
     from public.workspace_access()),
  row(true, 'subscription', null::text, 'trialing', false, 'team', 5,
      null::timestamptz)::text,
  'workspace_access on Team: plan team, 5 teachers, no grant'
);

-- The founder of Program XL.
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000659007","role":"authenticated"}', true);

select is(
  (select row(has_access, source, grant_kind, plan, teacher_cap, grant_ends_at)::text
     from public.workspace_access()),
  row(true, 'grant', 'program', 'program', 120,
      '2027-08-01 00:00:00+00'::timestamptz)::text,
  'workspace_access on a Program contract: its kind, its cap and when it ends'
);

select results_eq(
  $$ select kind, plan, teacher_cap from public.access_grants $$,
  $$ values ('program'::text, 'program'::text, 120) $$,
  'a teacher reads their own grant''s plan and cap'
);

select throws_ok(
  $$ select source_ref from public.access_grants $$,
  '42501', null,
  'a teacher cannot read a grant''s source_ref'
);

select throws_ok(
  $$ select * from private.billing_prices $$,
  '42501', null,
  'a teacher cannot read billing_prices'
);

select throws_ok(
  $$ select * from private.org_plan('00000000-0000-0000-0000-000000659f07') $$,
  '42501', null,
  'a teacher cannot call org_plan'
);

-- The founder of Beta.
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000659005","role":"authenticated"}', true);

select is(
  (select row(source, grant_kind, plan, teacher_cap, grant_ends_at)::text
     from public.workspace_access()),
  row('grant', 'beta', 'legacy', 10, null::timestamptz)::text,
  'workspace_access on a beta grant: legacy, 10 teachers'
);

-- The founder of the ladder, with nothing left that counts.
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000659001","role":"authenticated"}', true);

select is(
  (select row(has_access, source, grant_kind, plan, teacher_cap, grant_ends_at)::text
     from public.workspace_access()),
  row(false, 'none', null::text, null::text, 10, null::timestamptz)::text,
  'workspace_access with nothing that counts: no plan, 10 teachers'
);

select is(
  (select count(*)::int from public.access_grants where plan is not null),
  3,
  'a teacher reads the plan of each of their own grants, revoked ones too'
);

reset role;

-- ---------------------------------------------------------------------------
-- The function's shape
-- ---------------------------------------------------------------------------

select is(
  (select pg_get_function_result('public.workspace_access()'::regprocedure)),
  'TABLE(has_access boolean, source text, grant_kind text, status text, trial_end timestamp '
  'with time zone, current_period_end timestamp with time zone, cancel_at_period_end boolean, '
  'is_founder boolean, plan text, teacher_cap integer, grant_ends_at timestamp with time zone)',
  'workspace_access keeps its columns in order and appends plan, teacher_cap, grant_ends_at'
);

select ok(
  has_function_privilege('authenticated', 'public.workspace_access()', 'execute')
  and not has_function_privilege('anon', 'public.workspace_access()', 'execute'),
  'workspace_access is still for signed-in users only'
);

select ok(
  (select prosecdef and proconfig @> array['search_path=""']
     from pg_proc where oid = 'private.org_plan(uuid)'::regprocedure),
  'org_plan is a definer with an empty search_path'
);

select * from finish();
rollback;
