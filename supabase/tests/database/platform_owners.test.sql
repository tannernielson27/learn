-- Platform owners and Add a person (#687, ADR 0021): private.platform_owners, the owner check,
-- the People list and owner_add_person, all reached only by the service role.
--
-- Replaying the migration is checked outside this file (it is applied twice in a row, then this
-- file runs); here, every statement that could be replayed is one that changes nothing the second
-- time: the table only if missing, functions replaced, grants restated.
begin;
create extension if not exists pgtap with schema extensions;
select plan(51);

-- ---------------------------------------------------------------------------
-- Shape and privileges
-- ---------------------------------------------------------------------------

select has_table('private', 'platform_owners', 'the platform owners table exists');

select ok(
  (select relrowsecurity from pg_class where oid = 'private.platform_owners'::regclass),
  'platform_owners has row level security on'
);

select ok(
  not exists (
    select 1
      from (values ('anon'), ('authenticated'), ('service_role')) as r(role)
     cross join (values ('select'), ('insert'), ('update'), ('delete')) as p(priv)
     where has_table_privilege(r.role, 'private.platform_owners', p.priv)
  ),
  'no API role can read or write platform_owners, the service role included'
);

select ok(
  (select confdeltype = 'c'
     from pg_constraint
    where conrelid = 'private.platform_owners'::regclass
      and contype = 'f'
      and confrelid = 'public.profiles'::regclass),
  'profile_id references profiles on delete cascade'
);

select ok(
  not exists (
    select 1
      from (values ('public.is_platform_owner(uuid)'),
                   ('public.owner_list_people(uuid, text, integer, integer)'),
                   ('public.owner_add_person(uuid, text, text, text, text)')) as f(sig)
     cross join (values ('anon'), ('authenticated')) as r(role)
     where has_function_privilege(r.role, f.sig, 'execute')
  ),
  'anon and authenticated cannot execute any owner function'
);

select ok(
  (select bool_and(has_function_privilege('service_role', f.sig, 'execute'))
     from (values ('public.is_platform_owner(uuid)'),
                  ('public.owner_list_people(uuid, text, integer, integer)'),
                  ('public.owner_add_person(uuid, text, text, text, text)')) as f(sig)),
  'service_role can execute every owner function'
);

select ok(
  (select bool_and(p.prosecdef) from pg_proc p
    where p.oid in ('public.is_platform_owner(uuid)'::regprocedure,
                    'public.owner_list_people(uuid, text, integer, integer)'::regprocedure,
                    'public.owner_add_person(uuid, text, text, text, text)'::regprocedure,
                    'private.is_platform_owner(uuid)'::regprocedure)),
  'every owner function is security definer'
);

select ok(
  not exists (
    select 1 from (values ('anon'), ('authenticated'), ('service_role')) as r(role)
     where has_function_privilege(r.role, 'private.is_platform_owner(uuid)', 'execute')
  ),
  'no API role can call private.is_platform_owner directly'
);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (id, email, aud, role, raw_app_meta_data, raw_user_meta_data,
                        email_confirmed_at, last_sign_in_at)
values
  -- The owner.
  ('00000000-0000-0000-0000-0000006870a1', 'Owner@Example.test', 'authenticated', 'authenticated',
   '{"provider": "email"}', '{}', now(), now()),
  -- A teacher who is not an owner.
  ('00000000-0000-0000-0000-0000006870a2', 'not-owner@example.test', 'authenticated',
   'authenticated', '{"provider": "email"}', '{}', now(), null),
  -- Two fresh accounts: one goes through make_instructor, the other through Add a person.
  ('00000000-0000-0000-0000-0000006870b1', 'via-make-instructor@example.test', 'authenticated',
   'authenticated', '{"provider": "email"}', '{}', now(), null),
  ('00000000-0000-0000-0000-0000006870b2', 'Via-Owner@Example.test', 'authenticated',
   'authenticated', '{"provider": "email", "learn_email_unconfirmed": true}', '{}', now(), null),
  -- A student.
  ('00000000-0000-0000-0000-0000006870c1', 'student-687@example.test', 'authenticated',
   'authenticated', '{"provider": "email"}', '{}', now(), null),
  -- A teacher with a workspace of their own.
  ('00000000-0000-0000-0000-0000006870d1', 'own-teacher-687@example.test', 'authenticated',
   'authenticated', '{"provider": "email"}', '{}', now(), null),
  -- A fresh account that gets a workspace of its own from the owner.
  ('00000000-0000-0000-0000-0000006870e1', 'own-free-687@example.test', 'authenticated',
   'authenticated', '{"provider": "email"}', '{}', now(), null);

insert into private.platform_owners (profile_id, note)
values ('00000000-0000-0000-0000-0000006870a1', 'owner');

-- The shared workspace, as make_instructor finds or makes it; the not-owner teaches there.
select private.make_instructor('not-owner@example.test');
select private.make_instructor('via-make-instructor@example.test');

update public.profiles
   set org_id = (select p.org_id from public.profiles p
                  where p.id = '00000000-0000-0000-0000-0000006870a2'),
       role = 'student'
 where id = '00000000-0000-0000-0000-0000006870c1';

select public.register_instructor('00000000-0000-0000-0000-0000006870d1', 'Own 687 workspace');

-- ---------------------------------------------------------------------------
-- As the real API roles
-- ---------------------------------------------------------------------------

set local role authenticated;
select throws_ok(
  $$ select public.is_platform_owner('00000000-0000-0000-0000-0000006870a1') $$,
  '42501', null, 'a signed-in user is refused at is_platform_owner'
);
select throws_ok(
  $$ select * from public.owner_list_people('00000000-0000-0000-0000-0000006870a1') $$,
  '42501', null, 'a signed-in user is refused at owner_list_people'
);
select throws_ok(
  $$ select * from public.owner_add_person('00000000-0000-0000-0000-0000006870a1',
       'x@example.test', 'X', 'shared_workspace_teacher') $$,
  '42501', null, 'a signed-in user is refused at owner_add_person'
);
select throws_ok(
  $$ select * from private.platform_owners $$,
  '42501', null, 'a signed-in user cannot read platform_owners'
);
reset role;

set local role anon;
select throws_ok(
  $$ select public.is_platform_owner('00000000-0000-0000-0000-0000006870a1') $$,
  '42501', null, 'a signed-out visitor is refused at is_platform_owner'
);
reset role;

-- ---------------------------------------------------------------------------
-- The owner check
-- ---------------------------------------------------------------------------

set local role service_role;

select throws_ok(
  $$ select * from private.platform_owners $$,
  '42501', null, 'the service role cannot read platform_owners either'
);

select is(public.is_platform_owner('00000000-0000-0000-0000-0000006870a1'), true,
  'the owner is a platform owner');
select is(public.is_platform_owner('00000000-0000-0000-0000-0000006870a2'), false,
  'a teacher is not');
select is(public.is_platform_owner(null), false, 'nobody is not');

-- ---------------------------------------------------------------------------
-- Add a person: refusals
-- ---------------------------------------------------------------------------

select is(
  (select row(a.outcome, a.profile_id, a.org_id)::text
     from public.owner_add_person('00000000-0000-0000-0000-0000006870a2',
            'via-owner@example.test', 'Ada', 'shared_workspace_teacher') a),
  row('not_owner', null::uuid, null::uuid)::text,
  'a p_owner who is not a platform owner is answered not_owner'
);
select is(
  (select row(org_id, role)::text from public.profiles
    where id = '00000000-0000-0000-0000-0000006870b2'),
  row(null::uuid, null::public.org_role)::text,
  '... and nothing changed'
);

select is(
  (select a.outcome from public.owner_add_person('00000000-0000-0000-0000-0000006870a1',
     'nobody-687@example.test', 'Nobody', 'shared_workspace_teacher') a),
  'no_account', 'an address with no account is answered no_account'
);

select is(
  (select a.outcome from public.owner_add_person('00000000-0000-0000-0000-0000006870a1',
     'via-owner@example.test', 'Ada', 'somewhere_else') a),
  'invalid', 'an unknown destination is answered invalid'
);

select is(
  (select a.outcome from public.owner_add_person('00000000-0000-0000-0000-0000006870a1',
     'not an address', 'Ada', 'shared_workspace_teacher') a),
  'invalid', 'something that is not an address is answered invalid'
);

select is(
  (select a.outcome from public.owner_add_person('00000000-0000-0000-0000-0000006870a1',
     'own-free-687@example.test', 'Grace', 'own_workspace_free', '   ') a),
  'invalid', 'their own workspace without a reason is answered invalid'
);

select is(
  (select a.outcome from public.owner_add_person('00000000-0000-0000-0000-0000006870a1',
     'student-687@example.test', 'Stu', 'shared_workspace_teacher') a),
  'student', 'a student is refused for the shared workspace'
);
select is(
  (select a.outcome from public.owner_add_person('00000000-0000-0000-0000-0000006870a1',
     'student-687@example.test', 'Stu', 'own_workspace_free', 'Pilot') a),
  'student', 'and for a workspace of their own'
);
select is(
  (select role::text from public.profiles where id = '00000000-0000-0000-0000-0000006870c1'),
  'student', '... and stays a student'
);

select is(
  (select a.outcome from public.owner_add_person('00000000-0000-0000-0000-0000006870a1',
     'own-teacher-687@example.test', 'Own', 'shared_workspace_teacher') a),
  'already_teaches', 'a teacher with a workspace of their own is refused for the shared one'
);
select is(
  (select a.outcome from public.owner_add_person('00000000-0000-0000-0000-0000006870a1',
     'own-teacher-687@example.test', 'Own', 'own_workspace_free', 'Pilot') a),
  'already_teaches', 'and is not given a second workspace'
);
select is(
  (select o.name from public.profiles p join public.orgs o on o.id = p.org_id
    where p.id = '00000000-0000-0000-0000-0000006870d1'),
  'Own 687 workspace', '... and stays where they were'
);

select is(
  (select a.outcome from public.owner_add_person('00000000-0000-0000-0000-0000006870a1',
     'via-make-instructor@example.test', 'Made', 'own_workspace_free', 'Pilot') a),
  'already_teaches', 'a teacher in the shared workspace is not given a workspace of their own'
);

-- ---------------------------------------------------------------------------
-- Add a person: the shared LeaRN workspace
-- ---------------------------------------------------------------------------

select is(
  (select a.outcome from public.owner_add_person('00000000-0000-0000-0000-0000006870a1',
     '  VIA-owner@example.TEST ', 'Ada Lovelace', 'shared_workspace_teacher') a),
  'added', 'a fresh account is added to the shared workspace (any case, spaces trimmed)'
);

select is(
  (select row(p.org_id, p.role)::text from public.profiles p
    where p.id = '00000000-0000-0000-0000-0000006870b2'),
  (select row(p.org_id, p.role)::text from public.profiles p
    where p.id = '00000000-0000-0000-0000-0000006870b1'),
  'the result is exactly make_instructor''s: the same workspace and the instructor role'
);

select is(
  (select display_name from public.profiles where id = '00000000-0000-0000-0000-0000006870b2'),
  'Ada Lovelace', 'the name typed is saved on an account that had none'
);

select is(
  (select row(a.outcome, a.profile_id)::text
     from public.owner_add_person('00000000-0000-0000-0000-0000006870a1',
            'via-owner@example.test', 'Ada', 'shared_workspace_teacher') a),
  row('already_added', '00000000-0000-0000-0000-0000006870b2'::uuid)::text,
  'adding them again changes nothing and says they are already there'
);
select is(
  (select display_name from public.profiles where id = '00000000-0000-0000-0000-0000006870b2'),
  'Ada Lovelace', '... and keeps the name they had'
);

-- ---------------------------------------------------------------------------
-- Add a person: a workspace of their own, with free access
-- ---------------------------------------------------------------------------

create temporary table pgtap_added on commit drop as
select a.* from public.owner_add_person('00000000-0000-0000-0000-0000006870a1',
  'own-free-687@example.test', 'Grace Hopper', 'own_workspace_free', '  Nursing school pilot ') a;

select is((select outcome from pgtap_added), 'added', 'a fresh account gets a workspace of its own');

select is(
  (select row(o.name, o.self_registered, o.founder_id)::text
     from pgtap_added a join public.orgs o on o.id = a.org_id),
  row('Grace Hopper' || chr(8217) || 's workspace', true,
      '00000000-0000-0000-0000-0000006870e1'::uuid)::text,
  'named after them, self-registered and founded by them, as register_instructor makes one'
);

select is(
  (select row(p.org_id, p.role)::text from public.profiles p
    where p.id = '00000000-0000-0000-0000-0000006870e1'),
  (select row(a.org_id, 'instructor'::public.org_role)::text from pgtap_added a),
  'they teach there'
);

select is(
  (select row(g.kind, g.reason, g.granted_by, g.revoked_at, g.expires_at, g.plan, g.teacher_cap)::text
     from public.access_grants g join pgtap_added a on a.org_id = g.org_id),
  row('exempt', 'Nursing school pilot',
      'owner:00000000-0000-0000-0000-0000006870a1', null::timestamptz, null::timestamptz,
      null::text, null::integer)::text,
  'with one open free access grant, by the owner, for the reason given'
);

reset role;
select is(
  (select row(pl.plan, pl.teacher_cap, pl.source)::text
     from pgtap_added a, private.org_plan(a.org_id) pl),
  row('legacy', 10, 'exempt')::text,
  'which gives the workspace access and a cap of 10 teachers'
);
set local role service_role;

-- ---------------------------------------------------------------------------
-- The People list
-- ---------------------------------------------------------------------------

select throws_ok(
  $$ select * from public.owner_list_people('00000000-0000-0000-0000-0000006870a2') $$,
  '42501', null, 'a p_owner who is not a platform owner is refused the list'
);

select ok(
  (select count(*) >= 7 from public.owner_list_people('00000000-0000-0000-0000-0000006870a1',
     null, 200, 0)),
  'the owner is listed every account'
);

select is(
  (select row(l.email, l.display_name, l.role, l.org_shared, l.email_confirmed)::text
     from public.owner_list_people('00000000-0000-0000-0000-0000006870a1', 'VIA-OWNER') l),
  row('Via-Owner@Example.test', 'Ada Lovelace', 'instructor', true, false)::text,
  'a search finds an address in any case, with role, the shared workspace and unconfirmed'
);

select is(
  (select row(l.org_name, l.org_shared, l.access_source, l.access_plan, l.email_confirmed)::text
     from public.owner_list_people('00000000-0000-0000-0000-0000006870a1', 'grace') l),
  row('Grace Hopper' || chr(8217) || 's workspace', false, 'exempt', 'legacy', true)::text,
  'a search finds a name, and their own workspace is not the shared one'
);

select is(
  (select count(*)::int from public.owner_list_people('00000000-0000-0000-0000-0000006870a1',
     '687%_x')),
  0, 'percent and underscore in a search are matched literally'
);

select is(
  (select row(l.role, l.org_id, l.access_source)::text
     from public.owner_list_people('00000000-0000-0000-0000-0000006870a1', 'nobody-at-all') l),
  null, 'a search that matches nobody lists nobody'
);

select is(
  (select row(l.last_email_kind, l.last_email_status)::text
     from public.owner_list_people('00000000-0000-0000-0000-0000006870a1', 'via-owner') l),
  row(null::text, null::text)::text,
  'nobody has been emailed yet'
);

select ok(
  (select count(*) = 1 from public.log_email_send('owner_invite', 'via-owner@example.test',
     '00000000-0000-0000-0000-0000006870b2', '00000000-0000-0000-0000-0000006870a1')),
  'an invitation is logged'
);

select is(
  (select row(l.last_email_kind, l.last_email_status)::text
     from public.owner_list_people('00000000-0000-0000-0000-0000006870a1', 'via-owner') l),
  row('owner_invite', 'queued')::text,
  'the latest email and its status are listed'
);

select is(
  (select row(count(*), max(l.total_count))::text
     from public.owner_list_people('00000000-0000-0000-0000-0000006870a1', '-687@', 2, 0) l),
  row(2::bigint, 3::bigint)::text,
  'the limit is honoured and the total is the whole match'
);

select is(
  (select count(*)::int
     from public.owner_list_people('00000000-0000-0000-0000-0000006870a1', '-687@', 2, 2) l),
  1, 'the offset pages on'
);

reset role;

select * from finish();
rollback;
