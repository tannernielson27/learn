-- School, program and time zone on the profile (20261208000100_account_profile.sql, #703).
--
-- What is held here:
--   1. The columns are there, each nullable.
--   2. A signed-in person writes the new columns on their own row, and back to null.
--   3. Nobody writes another person's row: RLS leaves it as it was.
--   4. The grant is exactly these columns and display_name: role, org and onboarded_at stay shut,
--      and a visitor (anon) writes nothing.
--   5. The checks refuse an empty or too long school name, a program type or a student count that
--      is not one of the listed values, and a time zone Postgres does not know or that is too long.
--
-- Runs with `pnpm test:db`. Fixture ids of its own (…7030…); the closing rollback removes them.
begin;
create extension if not exists pgtap with schema extensions;
select plan(28);

insert into auth.users (id, email, aud, role, raw_app_meta_data, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000070300a1', 'teacher@profile703.test', 'authenticated',
   'authenticated', '{"provider": "email"}', '{}'),
  ('00000000-0000-0000-0000-0000070300b1', 'other@profile703.test', 'authenticated',
   'authenticated', '{"provider": "email"}', '{}');

insert into public.orgs (id, name, self_registered) values
  ('00000000-0000-0000-0000-0000070300f0', 'Profile 703', true);

update public.profiles set org_id = '00000000-0000-0000-0000-0000070300f0', role = 'instructor'
 where id in ('00000000-0000-0000-0000-0000070300a1', '00000000-0000-0000-0000-0000070300b1');

update public.profiles set school_name = 'Other School', time_zone = 'Europe/London'
 where id = '00000000-0000-0000-0000-0000070300b1';

create function pg_temp.act_as(account uuid) returns void
language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', account, 'role', 'authenticated')::text, true);
$$;

-- ---------------------------------------------------------------------------
-- 1. The columns
-- ---------------------------------------------------------------------------

select col_is_null('public', 'profiles', 'school_name', 'school_name is nullable');
select col_is_null('public', 'profiles', 'program_type', 'program_type is nullable');
select col_is_null('public', 'profiles', 'student_count', 'student_count is nullable');
select col_is_null('public', 'profiles', 'time_zone', 'time_zone is nullable');
select col_type_is('public', 'profiles', 'profile_prompted_at', 'timestamp with time zone',
  'profile_prompted_at is a timestamptz');

-- ---------------------------------------------------------------------------
-- 2. Their own row
-- ---------------------------------------------------------------------------

set local role authenticated;
select pg_temp.act_as('00000000-0000-0000-0000-0000070300a1');

select lives_ok(
  $$ update public.profiles
        set school_name = 'Westfield College of Nursing', program_type = 'bsn',
            student_count = '25_to_100', time_zone = 'America/Chicago',
            profile_prompted_at = now()
      where id = '00000000-0000-0000-0000-0000070300a1' $$,
  'a teacher saves school, program type, student count and time zone on their own row'
);

select row_eq(
  $$ select school_name, program_type, student_count, time_zone, profile_prompted_at is not null
       from public.profiles where id = '00000000-0000-0000-0000-0000070300a1' $$,
  row('Westfield College of Nursing'::text, 'bsn'::text, '25_to_100'::text,
      'America/Chicago'::text, true),
  'the row reads back what was saved'
);

select lives_ok(
  $$ update public.profiles
        set school_name = null, program_type = null, student_count = null, time_zone = null
      where id = '00000000-0000-0000-0000-0000070300a1' $$,
  'every field can be cleared again'
);

-- ---------------------------------------------------------------------------
-- 3. Someone else's row
-- ---------------------------------------------------------------------------

update public.profiles
   set school_name = 'Taken over', time_zone = 'Asia/Tokyo', profile_prompted_at = now()
 where id = '00000000-0000-0000-0000-0000070300b1';

reset role;
select row_eq(
  $$ select school_name, time_zone, profile_prompted_at
       from public.profiles where id = '00000000-0000-0000-0000-0000070300b1' $$,
  row('Other School'::text, 'Europe/London'::text, null::timestamptz),
  'another person''s row is left as it was'
);
set local role authenticated;

-- ---------------------------------------------------------------------------
-- 4. The grant
-- ---------------------------------------------------------------------------

select throws_ok(
  $$ update public.profiles set role = 'admin'
      where id = '00000000-0000-0000-0000-0000070300a1' $$,
  '42501', null, 'the role is still not theirs to write'
);
select throws_ok(
  $$ update public.profiles set org_id = null
      where id = '00000000-0000-0000-0000-0000070300a1' $$,
  '42501', null, 'the workspace is still not theirs to write'
);
select throws_ok(
  $$ update public.profiles set onboarded_at = now()
      where id = '00000000-0000-0000-0000-0000070300a1' $$,
  '42501', null, 'onboarded_at is still written only through mark_onboarded'
);

reset role;
select is(
  (select array_agg(column_name::text order by column_name::text)
     from information_schema.column_privileges
    where table_schema = 'public' and table_name = 'profiles'
      and grantee = 'authenticated' and privilege_type = 'UPDATE'),
  array['display_name', 'profile_prompted_at', 'program_type', 'school_name', 'student_count',
        'time_zone'],
  'authenticated may update exactly these columns'
);
select is(
  (select count(*)::int
     from information_schema.column_privileges
    where table_schema = 'public' and table_name = 'profiles'
      and grantee = 'anon' and privilege_type = 'UPDATE'),
  0,
  'anon may update no column'
);

-- ---------------------------------------------------------------------------
-- 5. The checks, on their own row
-- ---------------------------------------------------------------------------

set local role authenticated;
select pg_temp.act_as('00000000-0000-0000-0000-0000070300a1');

select throws_ok(
  $$ update public.profiles set school_name = ''
      where id = '00000000-0000-0000-0000-0000070300a1' $$,
  '23514', null, 'an empty school name is refused'
);
select throws_ok(
  $$ update public.profiles set school_name = '   '
      where id = '00000000-0000-0000-0000-0000070300a1' $$,
  '23514', null, 'a school name of only spaces is refused'
);
select throws_ok(
  $$ update public.profiles set school_name = ' Padded '
      where id = '00000000-0000-0000-0000-0000070300a1' $$,
  '23514', null, 'a school name is stored trimmed'
);
select throws_ok(
  format($$ update public.profiles set school_name = %L
             where id = '00000000-0000-0000-0000-0000070300a1' $$, repeat('a', 121)),
  '23514', null, 'a school name over 120 characters is refused'
);
select lives_ok(
  format($$ update public.profiles set school_name = %L
             where id = '00000000-0000-0000-0000-0000070300a1' $$, repeat('é', 120)),
  'a school name of 120 characters is kept, counted in characters'
);

select throws_ok(
  $$ update public.profiles set program_type = 'msn'
      where id = '00000000-0000-0000-0000-0000070300a1' $$,
  '23514', null, 'a program type that is not listed is refused'
);
select throws_ok(
  $$ update public.profiles set program_type = 'BSN'
      where id = '00000000-0000-0000-0000-0000070300a1' $$,
  '23514', null, 'program types are stored in lower case'
);
select lives_ok(
  $$ update public.profiles set program_type = 'adn' where id = '00000000-0000-0000-0000-0000070300a1';
     update public.profiles set program_type = 'pn' where id = '00000000-0000-0000-0000-0000070300a1';
     update public.profiles set program_type = 'other' where id = '00000000-0000-0000-0000-0000070300a1' $$,
  'adn, pn and other are kept'
);

select throws_ok(
  $$ update public.profiles set student_count = '250_plus'
      where id = '00000000-0000-0000-0000-0000070300a1' $$,
  '23514', null, 'a student count that is not one of the bands is refused'
);
select lives_ok(
  $$ update public.profiles set student_count = 'under_25' where id = '00000000-0000-0000-0000-0000070300a1';
     update public.profiles set student_count = '100_to_250' where id = '00000000-0000-0000-0000-0000070300a1';
     update public.profiles set student_count = 'over_250' where id = '00000000-0000-0000-0000-0000070300a1' $$,
  'under_25, 100_to_250 and over_250 are kept'
);

select throws_ok(
  $$ update public.profiles set time_zone = 'Mars/Olympus_Mons'
      where id = '00000000-0000-0000-0000-0000070300a1' $$,
  '23514', null, 'a time zone Postgres does not know is refused'
);
select throws_ok(
  format($$ update public.profiles set time_zone = %L
             where id = '00000000-0000-0000-0000-0000070300a1' $$, 'America/' || repeat('x', 60)),
  '23514', null, 'a time zone over 64 characters is refused'
);
select throws_ok(
  $$ update public.profiles set time_zone = 'posix/America/Denver'
      where id = '00000000-0000-0000-0000-0000070300a1' $$,
  '23514', null, 'a posix/ alias is refused, as for classes'
);
select lives_ok(
  $$ update public.profiles set time_zone = 'UTC'
      where id = '00000000-0000-0000-0000-0000070300a1' $$,
  'UTC is kept'
);

reset role;
select set_config('request.jwt.claims', '{}', true);

select * from finish();
rollback;
