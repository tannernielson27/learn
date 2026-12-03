-- A student leaves a class on their own (#709).
--
-- leave_class removes the caller's own membership and nothing else, refuses anon, and marks the
-- removal as the student's own so the join code lets them back in; a teacher's removal still
-- keeps a student out. The roster stops listing a student who left, the assignment report keeps
-- their work, and the reminder check no longer counts them.
--
-- Fixture ids of its own (…709…), and no savepoints: the closing rollback cleans up.
begin;
create extension if not exists pgtap with schema extensions;
select plan(34);

-- ---------------------------------------------------------------------------
-- Cast, as the superuser
-- ---------------------------------------------------------------------------

insert into public.orgs (id, name) values
  ('00000000-0000-0000-0000-0000007090a0', 'Leave school');

insert into auth.users (id, email, aud, role, raw_app_meta_data, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000007090a1', 'leave-teacher@example.test', 'authenticated',
   'authenticated', '{"provider": "email"}', '{}'),
  ('00000000-0000-0000-0000-0000007090d1', 'leave-ada@example.test', 'authenticated',
   'authenticated', '{"provider": "email"}', '{}'),
  ('00000000-0000-0000-0000-0000007090d2', 'leave-ben@example.test', 'authenticated',
   'authenticated', '{"provider": "email"}', '{}'),
  ('00000000-0000-0000-0000-0000007090d3', 'leave-cy@example.test', 'authenticated',
   'authenticated', '{"provider": "email"}', '{}');

update public.profiles set org_id = '00000000-0000-0000-0000-0000007090a0', role = 'instructor'
  where id = '00000000-0000-0000-0000-0000007090a1';
update public.profiles set org_id = '00000000-0000-0000-0000-0000007090a0', role = 'student'
  where id in ('00000000-0000-0000-0000-0000007090d1', '00000000-0000-0000-0000-0000007090d2',
               '00000000-0000-0000-0000-0000007090d3');

insert into public.classes (id, org_id, name) values
  ('00000000-0000-0000-0000-0000007090c1', '00000000-0000-0000-0000-0000007090a0', 'NUR 709'),
  ('00000000-0000-0000-0000-0000007090c2', '00000000-0000-0000-0000-0000007090a0', 'NUR 710');

insert into public.class_members (class_id, profile_id) values
  ('00000000-0000-0000-0000-0000007090c1', '00000000-0000-0000-0000-0000007090d1'),
  ('00000000-0000-0000-0000-0000007090c2', '00000000-0000-0000-0000-0000007090d1'),
  ('00000000-0000-0000-0000-0000007090c1', '00000000-0000-0000-0000-0000007090d2'),
  ('00000000-0000-0000-0000-0000007090c1', '00000000-0000-0000-0000-0000007090d3');

create temporary table issued as
  select c.id, c.join_code from public.classes c
   where c.id = '00000000-0000-0000-0000-0000007090c1';
grant select on issued to authenticated;

create function pg_temp.act_as(account uuid) returns void
language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', account, 'role', 'authenticated')::text, true);
$$;

create function pg_temp.member(class uuid, account uuid) returns boolean
language sql as $$
  select exists (select 1 from public.class_members m
                  where m.class_id = class and m.profile_id = account);
$$;

-- ---------------------------------------------------------------------------
-- The function
-- ---------------------------------------------------------------------------

select ok(
  (select p.prosecdef from pg_proc p where p.oid = 'public.leave_class(uuid)'::regprocedure),
  'leave_class is security definer'
);
select ok(
  (select p.proconfig @> array['search_path=""']
     from pg_proc p where p.oid = 'public.leave_class(uuid)'::regprocedure),
  'leave_class pins an empty search_path'
);
select ok(has_function_privilege('authenticated', 'public.leave_class(uuid)', 'execute'),
  'authenticated may call leave_class');
select ok(not has_function_privilege('anon', 'public.leave_class(uuid)', 'execute'),
  'anon may not call leave_class');
select ok(not has_function_privilege('service_role', 'public.leave_class(uuid)', 'execute'),
  'service_role is not granted leave_class (it has no auth.uid() to leave as)');
select col_not_null('private', 'class_removals', 'left_by_student',
  'class_removals.left_by_student is not null');
select col_default_is('private', 'class_removals', 'left_by_student', 'false',
  'a removal is a teacher''s unless leave_class says otherwise');

-- ---------------------------------------------------------------------------
-- anon is refused
-- ---------------------------------------------------------------------------

set local role anon;
select set_config('request.jwt.claims', '{"role": "anon"}', true);
select throws_ok(
  $$ select public.leave_class('00000000-0000-0000-0000-0000007090c1') $$,
  '42501', null, 'anon cannot call leave_class'
);
reset role;

-- ---------------------------------------------------------------------------
-- A signed-in role with no account is refused
-- ---------------------------------------------------------------------------

set local role authenticated;
select set_config('request.jwt.claims', '{"role": "authenticated"}', true);
select throws_ok(
  $$ select public.leave_class('00000000-0000-0000-0000-0000007090c1') $$,
  '42501', null, 'a call with no account behind it is refused'
);
reset role;

-- ---------------------------------------------------------------------------
-- A student cannot delete their own row, or anyone else's, past the function
-- ---------------------------------------------------------------------------

set local role authenticated;
select pg_temp.act_as('00000000-0000-0000-0000-0000007090d1');
select is_empty(
  $$ delete from public.class_members
      where class_id = '00000000-0000-0000-0000-0000007090c1'
        and profile_id = '00000000-0000-0000-0000-0000007090d2'
     returning profile_id $$,
  'a student cannot delete another student''s membership'
);
select is_empty(
  $$ delete from public.class_members
      where class_id = '00000000-0000-0000-0000-0000007090c1'
        and profile_id = '00000000-0000-0000-0000-0000007090d1'
     returning profile_id $$,
  'a student still has no delete policy of their own: leaving goes through leave_class'
);
reset role;

-- ---------------------------------------------------------------------------
-- Leaving: only the caller's own membership
-- ---------------------------------------------------------------------------

set local role authenticated;
select pg_temp.act_as('00000000-0000-0000-0000-0000007090d1');
select is(public.leave_class('00000000-0000-0000-0000-0000007090c1'), 'left',
  'a member leaves a class');
select is(public.leave_class('00000000-0000-0000-0000-0000007090c1'), 'not_member',
  'a second tap finds nothing to leave');
select is(public.leave_class('00000000-0000-0000-0000-0000007090ff'), 'not_member',
  'a class that does not exist is nothing to leave');
select is(
  (select count(*)::int from public.my_classes()), 1,
  'my_classes lists only the class still joined'
);
reset role;

select ok(not pg_temp.member('00000000-0000-0000-0000-0000007090c1',
                             '00000000-0000-0000-0000-0000007090d1'),
  'the caller''s membership of that class is gone');
select ok(pg_temp.member('00000000-0000-0000-0000-0000007090c2',
                         '00000000-0000-0000-0000-0000007090d1'),
  'the caller''s other class is untouched');
select ok(pg_temp.member('00000000-0000-0000-0000-0000007090c1',
                         '00000000-0000-0000-0000-0000007090d2'),
  'another student in the class is untouched');
select ok(
  (select r.left_by_student from private.class_removals r
    where r.class_id = '00000000-0000-0000-0000-0000007090c1'
      and r.profile_id = '00000000-0000-0000-0000-0000007090d1'),
  'the removal is recorded as the student''s own'
);
select ok(not private.is_current_member('00000000-0000-0000-0000-0000007090c1',
                                        '00000000-0000-0000-0000-0000007090d1'),
  'no longer a current member, so no assignment, reminder or share reaches them');

-- A teacher calling it has no membership to leave, and removes nobody.
set local role authenticated;
select pg_temp.act_as('00000000-0000-0000-0000-0000007090a1');
select is(public.leave_class('00000000-0000-0000-0000-0000007090c1'), 'not_member',
  'a teacher has no membership to leave');
select is(
  (select count(*)::int from public.class_roster('00000000-0000-0000-0000-0000007090c1')), 2,
  'the roster lists the two students still in the class, and not the one who left'
);
-- The teacher removes Cy the usual way.
select results_eq(
  $$ delete from public.class_members
      where class_id = '00000000-0000-0000-0000-0000007090c1'
        and profile_id = '00000000-0000-0000-0000-0000007090d3'
     returning profile_id $$,
  $$ values ('00000000-0000-0000-0000-0000007090d3'::uuid) $$,
  'a teacher still removes a student'
);
reset role;

select ok(
  not (select r.left_by_student from private.class_removals r
        where r.class_id = '00000000-0000-0000-0000-0000007090c1'
          and r.profile_id = '00000000-0000-0000-0000-0000007090d3'),
  'a teacher''s removal is not marked as the student''s own'
);

-- ---------------------------------------------------------------------------
-- Rejoining with the join code
-- ---------------------------------------------------------------------------

set local role authenticated;
select pg_temp.act_as('00000000-0000-0000-0000-0000007090d1');
select is(public.join_class_by_code((select join_code from issued)), 'joined',
  'a student who left rejoins with the join code');
reset role;

select ok(pg_temp.member('00000000-0000-0000-0000-0000007090c1',
                         '00000000-0000-0000-0000-0000007090d1'),
  'the membership is back');
select ok(not exists (select 1 from private.class_removals r
                       where r.class_id = '00000000-0000-0000-0000-0000007090c1'
                         and r.profile_id = '00000000-0000-0000-0000-0000007090d1'),
  'the record of having left is cleared on rejoining');
select ok(private.is_current_member('00000000-0000-0000-0000-0000007090c1',
                                    '00000000-0000-0000-0000-0000007090d1'),
  'a current member again');

set local role authenticated;
select pg_temp.act_as('00000000-0000-0000-0000-0000007090d3');
select is(public.join_class_by_code((select join_code from issued)), 'invalid',
  'a student a teacher removed is still refused');
reset role;
select ok(not pg_temp.member('00000000-0000-0000-0000-0000007090c1',
                             '00000000-0000-0000-0000-0000007090d3'),
  'and stays out');

-- ---------------------------------------------------------------------------
-- A teacher's removal put back by hand without clearing it stays a teacher's
-- ---------------------------------------------------------------------------

insert into public.class_members (class_id, profile_id) values
  ('00000000-0000-0000-0000-0000007090c1', '00000000-0000-0000-0000-0000007090d3');

set local role authenticated;
select pg_temp.act_as('00000000-0000-0000-0000-0000007090d3');
select is(public.leave_class('00000000-0000-0000-0000-0000007090c1'), 'left',
  'a student put back by hand can leave');
select is(public.join_class_by_code((select join_code from issued)), 'invalid',
  'but the teacher''s removal on record still keeps them out');
reset role;

-- ---------------------------------------------------------------------------
-- Leaving twice in a row and rejoining again
-- ---------------------------------------------------------------------------

set local role authenticated;
select pg_temp.act_as('00000000-0000-0000-0000-0000007090d2');
select is(public.leave_class('00000000-0000-0000-0000-0000007090c1'), 'left',
  'another student leaves');
select is(public.join_class_by_code((select join_code from issued)), 'joined',
  'and rejoins');
reset role;

select * from finish();
rollback;
