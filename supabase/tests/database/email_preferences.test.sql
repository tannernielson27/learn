-- Email preferences and one-click unsubscribe (#707): public.email_preferences, its RLS and
-- column grants, log_optional_email_send and set_email_preference.
begin;
create extension if not exists pgtap with schema extensions;
select plan(28);

insert into auth.users (id, email, aud, role)
values
  ('00000000-0000-0000-0000-000000707aaa', 'prefs-a@example.test', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-000000707bbb', 'prefs-b@example.test', 'authenticated', 'authenticated');

-- ---------------------------------------------------------------------------
-- Shape, defaults and privileges
-- ---------------------------------------------------------------------------

select has_table('public', 'email_preferences', 'the email preferences table exists');

select ok(
  (select relrowsecurity from pg_class where oid = 'public.email_preferences'::regclass),
  'email_preferences has row level security on'
);

select col_default_is(
  'public', 'email_preferences', 'assignment_reminders', 'true',
  'assignment reminders default to on'
);

select col_not_null('public', 'email_preferences', 'assignment_reminders',
  'a switch is on or off, never unknown');

select ok(
  not has_table_privilege('anon', 'public.email_preferences', 'select')
    and not has_table_privilege('anon', 'public.email_preferences', 'insert')
    and not has_table_privilege('anon', 'public.email_preferences', 'update'),
  'anon can neither read nor write email preferences'
);

select ok(
  not has_table_privilege('authenticated', 'public.email_preferences', 'delete')
    and not has_column_privilege('authenticated', 'public.email_preferences', 'updated_at', 'update')
    and not has_column_privilege('authenticated', 'public.email_preferences', 'profile_id', 'update')
    and has_column_privilege('authenticated', 'public.email_preferences', 'assignment_reminders', 'update'),
  'a signed-in user may change the switches and nothing else'
);

select ok(
  not exists (
    select 1
      from (values ('public.log_optional_email_send(text, text, text, uuid, uuid)'),
                   ('public.set_email_preference(uuid, text, boolean)')) as f(sig)
     cross join (values ('anon'), ('authenticated')) as r(role)
     where has_function_privilege(r.role, f.sig, 'execute')
  ),
  'anon and authenticated cannot execute the preference functions'
);

select ok(
  has_function_privilege('service_role', 'public.log_optional_email_send(text, text, text, uuid, uuid)', 'execute')
    and has_function_privilege('service_role', 'public.set_email_preference(uuid, text, boolean)', 'execute'),
  'service_role can execute both preference functions'
);

select ok(
  not has_function_privilege('service_role', 'private.email_category_on(uuid, text)', 'execute')
    and not has_function_privilege('authenticated', 'private.email_category_on(uuid, text)', 'execute'),
  'nobody but the owner calls the category check directly'
);

-- ---------------------------------------------------------------------------
-- Own row only
-- ---------------------------------------------------------------------------

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000707aaa","role":"authenticated"}', true);

select lives_ok(
  $$ insert into public.email_preferences (profile_id, assignment_reminders)
     values ('00000000-0000-0000-0000-000000707aaa', false) $$,
  'a person makes their own row'
);

select throws_ok(
  $$ insert into public.email_preferences (profile_id, assignment_reminders)
     values ('00000000-0000-0000-0000-000000707bbb', false) $$,
  '42501', null, 'a person cannot make someone else''s row'
);

select is(
  (select count(*)::int from public.email_preferences),
  1, 'a person sees one row: their own'
);

update public.email_preferences set assignment_reminders = true
 where profile_id = '00000000-0000-0000-0000-000000707aaa';
select is(
  (select assignment_reminders from public.email_preferences
    where profile_id = '00000000-0000-0000-0000-000000707aaa'),
  true, 'a person changes their own switch'
);

select throws_ok(
  $$ update public.email_preferences set updated_at = now() - interval '1 day' $$,
  '42501', null, 'a person cannot write updated_at'
);

select throws_ok(
  $$ delete from public.email_preferences $$,
  '42501', null, 'a person cannot delete their row'
);

reset role;

-- B's row, made by the service role, then B's neighbour A tries to read and change it.
set local role service_role;
select lives_ok(
  $$ select public.set_email_preference('00000000-0000-0000-0000-000000707bbb', 'assignment_reminders', false) $$,
  'the service role switches a category off for an account'
);
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000707aaa","role":"authenticated"}', true);
update public.email_preferences set assignment_reminders = true
 where profile_id = '00000000-0000-0000-0000-000000707bbb';
reset role;

select is(
  (select assignment_reminders from public.email_preferences
    where profile_id = '00000000-0000-0000-0000-000000707bbb'),
  false, 'a person cannot change someone else''s switch'
);

set local role anon;
select throws_ok(
  $$ select * from public.email_preferences $$,
  '42501', null, 'a signed-out visitor is refused at the table'
);
select throws_ok(
  $$ select public.set_email_preference('00000000-0000-0000-0000-000000707aaa', 'assignment_reminders', false) $$,
  '42501', null, 'a signed-out visitor is refused at set_email_preference'
);
reset role;

-- ---------------------------------------------------------------------------
-- Logging an optional send
-- ---------------------------------------------------------------------------

set local role service_role;

select is(
  (select l.status from public.log_optional_email_send(
     'reminder', 'assignment_reminders', 'prefs-b@example.test',
     '00000000-0000-0000-0000-000000707bbb') l),
  'opted_out', 'an account that switched the category off gets nothing'
);

select is(
  (select l.status from public.log_optional_email_send(
     'reminder', 'assignment_reminders', 'prefs-a@example.test',
     '00000000-0000-0000-0000-000000707aaa') l),
  'queued', 'an account with the category on is queued'
);

-- An account that never chose: no row, so on.
reset role;
delete from public.email_preferences where profile_id = '00000000-0000-0000-0000-000000707aaa';
set local role service_role;
select is(
  (select l.status from public.log_optional_email_send(
     'reminder', 'assignment_reminders', 'prefs-a@example.test',
     '00000000-0000-0000-0000-000000707aaa') l),
  'queued', 'an account with no row gets the email (default on)'
);

select is(
  (select l.status from public.log_optional_email_send(
     'reminder', 'assignment_reminders', 'nobody@example.test', null) l),
  'queued', 'an optional email to no account is queued'
);

select throws_ok(
  $$ select * from public.log_optional_email_send('reminder', 'product_news', 'x@example.test', null) $$,
  '22023', 'unknown email category', 'an unknown category is refused'
);

select throws_ok(
  $$ select public.set_email_preference('00000000-0000-0000-0000-000000707aaa', 'billing', false) $$,
  '22023', 'unknown email category', 'a required kind has no switch to set'
);

select lives_ok(
  $$ select public.set_email_preference('00000000-0000-0000-0000-00000070dead', 'assignment_reminders', false) $$,
  'an unknown account answers the same as a known one'
);

reset role;

select is(
  (select row(l.status::text, l.error_kind)::text from private.email_log l
    where l.profile_id = '00000000-0000-0000-0000-000000707bbb'
    order by l.created_at desc limit 1),
  row('suppressed', 'opted_out')::text,
  'the opted-out send is logged as suppressed, opted_out'
);

select is(
  (select count(*)::int from public.email_preferences
    where profile_id = '00000000-0000-0000-0000-00000070dead'),
  0, 'no row is made for an account that does not exist'
);

select * from finish();
rollback;
