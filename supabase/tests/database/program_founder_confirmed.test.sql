-- Program grants go only to a confirmed founder address (#664 follow-up,
-- 20261206000100_program_founder_confirmed). Open sign-up makes the account confirmed in auth but
-- marks it learn_email_unconfirmed until the welcome email is opened (src/lib/auth/signUp.ts): that
-- mark, like a null email_confirmed_at, is 'unknown_founder'. Once cleared, the address is found.
--
-- Runs with `pnpm test:db`. Fixture ids of its own (…664c…); the closing rollback removes them.
begin;
create extension if not exists pgtap with schema extensions;
select plan(6);

insert into auth.users (id, email, aud, role, raw_app_meta_data, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000664ca1', 'una@confirm.test', 'authenticated', 'authenticated',
   '{"provider": "email", "learn_email_unconfirmed": true}', '{}');

-- As signUp leaves it: confirmed in auth, marked unconfirmed by LeaRN.
update auth.users set email_confirmed_at = now()
 where id = '00000000-0000-0000-0000-000000664ca1';

insert into public.orgs (id, name, self_registered) values
  ('00000000-0000-0000-0000-000000664cf1', 'Unconfirmed 664', true);

update public.profiles set org_id = '00000000-0000-0000-0000-000000664cf1', role = 'instructor'
 where id = '00000000-0000-0000-0000-000000664ca1';
update public.orgs set founder_id = '00000000-0000-0000-0000-000000664ca1'
 where id = '00000000-0000-0000-0000-000000664cf1';

select is(
  private.program_founder_org('una@confirm.test'),
  null::uuid,
  'an address still marked learn_email_unconfirmed is not a founder'
);

select results_eq(
  $$ select status from public.grant_program_trial('una@confirm.test', 'S', null, null,
                                                   'owner') $$,
  $$ values ('unknown_founder'::text) $$,
  'no trial for it'
);

-- Without the mark but never confirmed in auth: still not a founder.
update auth.users
   set email_confirmed_at = null,
       raw_app_meta_data = raw_app_meta_data - 'learn_email_unconfirmed'
 where id = '00000000-0000-0000-0000-000000664ca1';

select is(
  private.program_founder_org('una@confirm.test'),
  null::uuid,
  'an address auth has not confirmed is not a founder'
);

select results_eq(
  $$ select status from public.grant_program('una@confirm.test', 'S', null, '2027-01-01',
                                             '2027-08-31', null, 'INV-664C', 'owner') $$,
  $$ values ('unknown_founder'::text) $$,
  'no contract for it either'
);

-- The welcome email opened: confirmed and unmarked.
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
