-- Changing the sign-in email (#704, 20261208000700_email_change_kinds.sql): the three email log
-- kinds, and the account page's Cancel, which drops only the caller's own pending change.
begin;
create extension if not exists pgtap with schema extensions;
select plan(12);

select ok(
  (select array_agg(e.enumlabel::text) from pg_enum e
    where e.enumtypid = 'private.email_kind'::regtype)
    @> array['email_change_current', 'email_change_new', 'email_changed'],
  'private.email_kind has the three email change kinds'
);

select has_function('public', 'cancel_my_email_change', array[]::text[], 'cancel exists');
select ok(
  has_function_privilege('authenticated', 'public.cancel_my_email_change()', 'execute')
    and not has_function_privilege('anon', 'public.cancel_my_email_change()', 'execute')
    and not has_function_privilege('service_role', 'public.cancel_my_email_change()', 'execute'),
  'only a signed-in person may cancel'
);
select is(
  (select prosecdef from pg_proc where oid = 'public.cancel_my_email_change()'::regprocedure),
  true,
  'cancel is security definer'
);

-- Two accounts, each with a change waiting for both links. Fixture ids of its own (…0704…).
insert into auth.users (id, email, aud, role, email_change, email_change_token_current,
                        email_change_token_new, email_change_confirm_status)
values
  ('00000000-0000-4000-8000-000000070401', 'one@learn.example', 'authenticated',
   'authenticated', 'one.new@learn.example', 'hash-current-1', 'hash-new-1', 0),
  ('00000000-0000-4000-8000-000000070402', 'two@learn.example', 'authenticated',
   'authenticated', 'two.new@learn.example', 'hash-current-2', 'hash-new-2', 1);

insert into auth.one_time_tokens (id, user_id, token_type, token_hash, relates_to)
values
  (gen_random_uuid(), '00000000-0000-4000-8000-000000070401', 'email_change_token_current',
   'hash-current-1', 'one@learn.example'),
  (gen_random_uuid(), '00000000-0000-4000-8000-000000070401', 'email_change_token_new',
   'hash-new-1', 'one.new@learn.example'),
  (gen_random_uuid(), '00000000-0000-4000-8000-000000070401', 'recovery_token',
   'hash-recovery-1', 'one@learn.example'),
  (gen_random_uuid(), '00000000-0000-4000-8000-000000070402', 'email_change_token_new',
   'hash-new-2', 'two.new@learn.example');

-- Nobody signed in: refused.
set local role authenticated;
select set_config('request.jwt.claims', '{}', true);
select throws_ok(
  'select public.cancel_my_email_change()',
  '42501',
  'not signed in',
  'cancel refuses a caller who is not signed in'
);

-- The first account cancels its own change.
select set_config('request.jwt.claims',
  json_build_object('sub', '00000000-0000-4000-8000-000000070401', 'role', 'authenticated')::text,
  true);
select is(public.cancel_my_email_change(), true, 'cancel answers true when there was a change');
select is(public.cancel_my_email_change(), false, 'and false when there is none left');
reset role;

select is(
  (select row(u.email::text, u.email_change::text, u.email_change_token_current::text,
              u.email_change_token_new::text, u.email_change_confirm_status)::text
     from auth.users u where u.id = '00000000-0000-4000-8000-000000070401'),
  row('one@learn.example', '', '', '', 0)::text,
  'the address stays and the pending change and both tokens are gone'
);
select is(
  (select count(*)::int from auth.one_time_tokens
    where user_id = '00000000-0000-4000-8000-000000070401'
      and token_type in ('email_change_token_current', 'email_change_token_new')),
  0,
  'both email change links stop working'
);
select is(
  (select count(*)::int from auth.one_time_tokens
    where user_id = '00000000-0000-4000-8000-000000070401' and token_type = 'recovery_token'),
  1,
  'any other token of the account is left alone'
);
select is(
  (select u.email_change::text from auth.users u
    where u.id = '00000000-0000-4000-8000-000000070402'),
  'two.new@learn.example',
  'another account''s pending change is untouched'
);
select is(
  (select count(*)::int from auth.one_time_tokens
    where user_id = '00000000-0000-4000-8000-000000070402'),
  1,
  'and so is its link'
);

select * from finish();
rollback;
