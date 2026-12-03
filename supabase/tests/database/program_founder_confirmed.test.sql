-- Program grants go only to a confirmed founder address (#664 follow-up,
-- 20261206000100_program_founder_confirmed). An address that has not been confirmed is
-- 'unknown_founder' for a trial and a contract; once confirmed, the same address is found.
--
-- Runs with `pnpm test:db`. Fixture ids of its own (…664c…); the closing rollback removes them.
begin;
create extension if not exists pgtap with schema extensions;
select plan(4);

insert into auth.users (id, email, aud, role, raw_app_meta_data, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000664ca1', 'una@confirm.test', 'authenticated', 'authenticated',
   '{"provider": "email"}', '{}');

insert into public.orgs (id, name, self_registered) values
  ('00000000-0000-0000-0000-000000664cf1', 'Unconfirmed 664', true);

update public.profiles set org_id = '00000000-0000-0000-0000-000000664cf1', role = 'instructor'
 where id = '00000000-0000-0000-0000-000000664ca1';
update public.orgs set founder_id = '00000000-0000-0000-0000-000000664ca1'
 where id = '00000000-0000-0000-0000-000000664cf1';

select is(
  private.program_founder_org('una@confirm.test'),
  null,
  'an unconfirmed address is not a founder'
);

select results_eq(
  $$ select status from public.grant_program_trial('una@confirm.test', 'S', null, null,
                                                   'owner') $$,
  $$ values ('unknown_founder'::text) $$,
  'no trial for an unconfirmed address'
);

update auth.users set email_confirmed_at = now()
 where id = '00000000-0000-0000-0000-000000664ca1';

select is(
  private.program_founder_org('una@confirm.test'),
  '00000000-0000-0000-0000-000000664cf1'::uuid,
  'once confirmed, the address finds the workspace it started'
);

select results_eq(
  $$ select status from public.grant_program_trial('una@confirm.test', 'S', null, null,
                                                   'owner') $$,
  $$ values ('granted'::text) $$,
  'and a trial is granted'
);

select * from finish();
rollback;
