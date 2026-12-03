-- Semester codes (#663, milestone S17: Plans, ADR 0020): the owner issues a single-use code for a
-- semester pass, the founder it was meant for types it in Billing, pays once through Checkout,
-- and the webhook grants five months.
--
-- What is held here:
--   1. Structure and privileges: RLS on private.offer_codes and no client privilege on it; the
--      code itself has no column; the five functions are the server's (service_role) only.
--   2. Issuing: a code is stored as the digest it was given, under a trimmed, lower-case address
--      or none; a code (not a digest), an unknown offer and a long note are refused; a digest
--      issued twice is refused.
--   3. Checking: the founder it was meant for gets the offer however the code is typed. Every
--      refusal is the same error (PT403, one message): unknown, malformed, used, revoked,
--      expired, another address, a teacher who did not start the workspace, a student, an
--      account with no role, and a workspace with a live subscription.
--   4. Granting: one semester grant, its plan and cap from billing_prices, five months, the
--      Checkout Session as source_ref; the code is marked used; a second call is a no-op. An
--      open pass is extended from its end; an expired one restarts now.
--   5. Listing and revoking, by id or by digest; neither shows a digest.
--   6. Clients: a teacher can call none of the functions.
--
-- Runs with `pnpm test:db`. Fixture ids of its own (…663…); the closing rollback removes them.
begin;
create extension if not exists pgtap with schema extensions;
select plan(64);

-- ---------------------------------------------------------------------------
-- Cast, as the superuser
-- ---------------------------------------------------------------------------

-- a1 Fay started workspace A; a2 Tom teaches there; a3 Sue is a student there.
-- b1 Oli started workspace B, which has a live subscription.
-- c1 Ann started workspace C, which has an open semester pass.
-- d1 Ray has no role. e1 Eve started workspace E, whose semester pass has run out.
insert into auth.users (id, email, aud, role, raw_app_meta_data, raw_user_meta_data)
select ('00000000-0000-0000-0000-0000006630' || n)::uuid, name || '@offer.test',
       'authenticated', 'authenticated', '{"provider": "email"}', '{}'
  from (values ('a1', 'fay'), ('a2', 'tom'), ('a3', 'sue'), ('b1', 'oli'), ('c1', 'ann'),
               ('d1', 'ray'), ('e1', 'eve')) as cast_list (n, name);

insert into public.orgs (id, name, self_registered) values
  ('00000000-0000-0000-0000-000000663f0a', 'Offer A 663', true),
  ('00000000-0000-0000-0000-000000663f0b', 'Offer B 663', true),
  ('00000000-0000-0000-0000-000000663f0c', 'Offer C 663', true),
  ('00000000-0000-0000-0000-000000663f0e', 'Offer E 663', true);

update public.profiles
   set org_id = ('00000000-0000-0000-0000-000000663f0' || substr(right(id::text, 2), 1, 1))::uuid,
       role = 'instructor'
 where id in ('00000000-0000-0000-0000-0000006630a1', '00000000-0000-0000-0000-0000006630a2',
              '00000000-0000-0000-0000-0000006630b1', '00000000-0000-0000-0000-0000006630c1',
              '00000000-0000-0000-0000-0000006630e1');
update public.profiles set org_id = '00000000-0000-0000-0000-000000663f0a', role = 'student'
 where id = '00000000-0000-0000-0000-0000006630a3';
update public.orgs o
   set founder_id = ('00000000-0000-0000-0000-0000006630' || right(o.id::text, 1) || '1')::uuid
 where o.id::text like '00000000-0000-0000-0000-000000663f0_';

insert into public.workspace_billing
  (org_id, stripe_customer_id, stripe_subscription_id, status, price_lookup_key,
   current_period_end, livemode)
values
  ('00000000-0000-0000-0000-000000663f0b', 'cus_663_b', 'sub_663_b', 'active',
   'learn_team_annual_v1', now() + interval '6 months', false),
  -- A lapsed subscription does not stand in the way.
  ('00000000-0000-0000-0000-000000663f0a', 'cus_663_a', 'sub_663_a', 'canceled',
   'learn_monthly_v1', now() - interval '1 month', false);

insert into public.access_grants (org_id, kind, plan, teacher_cap, expires_at, granted_by,
                                  source_ref)
values
  ('00000000-0000-0000-0000-000000663f0c', 'semester', 'team', 5,
   '2027-03-01 07:00:00+00', 'offer_code:earlier', 'cs_test_663earlierC'),
  ('00000000-0000-0000-0000-000000663f0e', 'semester', 'individual', 1,
   now() - interval '3 days', 'offer_code:earlier', 'cs_test_663earlierE');

-- The digest the script sends for a code: SHA-256 of 'SEM-XXXX-XXXX-XXXX', hex.
create function pg_temp.digest(p_code text) returns text
language sql immutable as $$ select encode(sha256(convert_to(p_code, 'UTF8')), 'hex') $$;

-- Every code issued here, by a name.
create temporary table issued (name text primary key, code text, code_id uuid);

create function pg_temp.issue(p_name text, p_code text, p_offer text, p_email text)
returns text
language plpgsql as $$
declare
  result record;
begin
  select * into result
    from public.issue_offer_code(pg_temp.digest(p_code), p_offer, p_email, 'note ' || p_name,
                                 'pgtap');
  insert into issued values (p_name, p_code, result.code_id);
  return result.status;
end;
$$;

create function pg_temp.id_of(p_name text) returns uuid
language sql stable as $$ select code_id from issued where name = p_name $$;

-- ---------------------------------------------------------------------------
-- 1. Structure and privileges
-- ---------------------------------------------------------------------------

select ok(
  (select relrowsecurity from pg_class where oid = 'private.offer_codes'::regclass),
  'RLS is on for offer_codes'
);

select ok(
  (select bool_and(not has_table_privilege(r, 'private.offer_codes', p))
     from unnest(array['anon', 'authenticated', 'service_role']) as r,
          unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE']) as p),
  'offer_codes is read and written by no client'
);

select columns_are(
  'private', 'offer_codes',
  array['id', 'code_hash', 'offer', 'email', 'created_by', 'note', 'created_at', 'expires_at',
        'used_at', 'used_by', 'used_org', 'checkout_session_id', 'revoked_at'],
  'offer_codes has a digest and no column for the code itself'
);

select ok(
  (select bool_and(has_function_privilege('service_role', f, 'execute'))
     from unnest(array[
       'public.issue_offer_code(text, text, text, text, text)',
       'public.list_offer_codes()',
       'public.revoke_offer_code(uuid, text)',
       'public.check_offer_code(uuid, text)',
       'public.grant_semester(uuid, uuid, text)']) as f),
  'the server (service_role) calls the five functions'
);

select ok(
  (select bool_and(not has_function_privilege(r, f, 'execute'))
     from unnest(array['anon', 'authenticated']) as r,
          unnest(array[
            'public.issue_offer_code(text, text, text, text, text)',
            'public.list_offer_codes()',
            'public.revoke_offer_code(uuid, text)',
            'public.check_offer_code(uuid, text)',
            'public.grant_semester(uuid, uuid, text)']) as f),
  'anon and a signed-in account call none of them'
);

select is(
  private.offer_code_digest(' sem 7k3m 9qrt 2vwx '),
  '537e529c915a05af773115a8bbe305a95a02564ce33ecfb3caa31df41d7509c6',
  'a typed code''s digest is the one the script stores (scripts/offer-code/token.test.ts)'
);

-- ---------------------------------------------------------------------------
-- 2. Issuing
-- ---------------------------------------------------------------------------

select is(pg_temp.issue('fay', 'SEM-7K3M-9QRT-2VWX', 'team_semester', '  Fay@Offer.TEST '),
          'issued', 'a code bound to an address is issued');
select is(pg_temp.issue('open', 'SEM-A1B2-C3D4-E5F6', 'individual_semester', null),
          'issued', 'a code bound to no address is issued');
select is(pg_temp.issue('ann', 'SEM-HJKM-NPQR-STVW', 'individual_semester', 'ann@offer.test'),
          'issued', 'Ann''s code is issued');
select is(pg_temp.issue('eve', 'SEM-0000-1111-2222', 'team_semester', ''),
          'issued', 'an empty address is no address');
select is(pg_temp.issue('oli', 'SEM-3333-4444-5555', 'team_semester', null), 'issued',
          'Oli''s code is issued');
select is(pg_temp.issue('revoked', 'SEM-6666-7777-8888', 'team_semester', null), 'issued',
          'a code to revoke is issued');
select is(pg_temp.issue('race', 'SEM-9999-AAAA-BBBB', 'team_semester', null), 'issued',
          'a code for the race is issued');

select results_eq(
  $$ select code_hash, offer, email, note, created_by from private.offer_codes
      where id = pg_temp.id_of('fay') $$,
  $$ values (pg_temp.digest('SEM-7K3M-9QRT-2VWX'), 'team_semester', 'fay@offer.test',
             'note fay', 'pgtap') $$,
  'the digest is stored, and the address trimmed and in lower case'
);

select results_eq(
  $$ select email is null, expires_at = now() + interval '30 days', used_at is null
       from private.offer_codes where id in (pg_temp.id_of('open'), pg_temp.id_of('eve'))
      order by id $$,
  $$ values (true, true, true), (true, true, true) $$,
  'no address binds nothing; an unused code lasts 30 days'
);

select is(
  (select count(*)::integer from private.offer_codes o, issued i
    where i.code_id is not null
      and (o.code_hash = i.code or o.code_hash = lower(i.code) or o.note like '%' || i.code || '%')),
  0,
  'no column holds a code'
);

select throws_ok(
  $$ select * from public.issue_offer_code('SEM-7K3M-9QRT-2VWX', 'team_semester', null, null,
                                           'pgtap') $$,
  '22023', null, 'a code where the digest belongs is refused'
);

select throws_ok(
  $$ select * from public.issue_offer_code(pg_temp.digest('SEM-CCCC-DDDD-EEEE'), 'team_annual',
                                           null, null, 'pgtap') $$,
  '22023', null, 'an offer other than the two semester passes is refused'
);

select throws_ok(
  $$ select * from public.issue_offer_code(pg_temp.digest('SEM-CCCC-DDDD-EEEE'), 'team_semester',
                                           null, repeat('n', 501), 'pgtap') $$,
  '22023', null, 'a note over 500 characters is refused'
);

select is(
  (select status from public.issue_offer_code(pg_temp.digest('SEM-CCCC-DDDD-EEEE'),
                                              'team_semester', 'not an address', null, 'pgtap')),
  'invalid_email', 'a bound address must be one bare address'
);

select is(
  (select status from public.issue_offer_code(pg_temp.digest('SEM-7K3M-9QRT-2VWX'),
                                              'individual_semester', null, null, 'pgtap')),
  'duplicate', 'a digest already issued is refused'
);

-- An expired code, made by hand.
insert into private.offer_codes (code_hash, offer, created_by, expires_at)
values (pg_temp.digest('SEM-DDDD-EEEE-FFFF'), 'team_semester', 'pgtap', now() - interval '1 day');

-- ---------------------------------------------------------------------------
-- 3. Checking
-- ---------------------------------------------------------------------------

select results_eq(
  $$ select code_id, offer from public.check_offer_code('00000000-0000-0000-0000-0000006630a1',
                                                       'SEM-7K3M-9QRT-2VWX') $$,
  $$ values (pg_temp.id_of('fay'), 'team_semester') $$,
  'the founder it was meant for gets the offer'
);

select results_eq(
  $$ select code_id from public.check_offer_code('00000000-0000-0000-0000-0000006630a1',
                                                 ' sem 7k3m 9qrt 2vwx ') $$,
  $$ values (pg_temp.id_of('fay')) $$,
  'however it is typed: lower case, spaces, no hyphens'
);

select results_eq(
  $$ select a.code_id, b.code_id
       from public.check_offer_code('00000000-0000-0000-0000-0000006630a1',
                                    'SEM-AiB2-C3D4-E5F6') a,
            public.check_offer_code('00000000-0000-0000-0000-0000006630a1',
                                    'semalb2c3d4e5f6') b $$,
  $$ values (pg_temp.id_of('open'), pg_temp.id_of('open')) $$,
  'I and L read as 1 (Crockford), and an unbound code works for any founder'
);

-- Every refusal, one by one: the same code and the same message.
select throws_ok(format('select * from public.check_offer_code(%L, %L)', u, c),
                 'PT403', 'this code cannot be used', why)
  from (values
    ('00000000-0000-0000-0000-0000006630a1', 'SEM-ZZZZ-ZZZZ-ZZZZ', 'an unknown code'),
    ('00000000-0000-0000-0000-0000006630a1', 'hello', 'a malformed code'),
    ('00000000-0000-0000-0000-0000006630a1', '', 'an empty code'),
    ('00000000-0000-0000-0000-0000006630a1', 'SEM-UUUU-UUUU-UUUU', 'a U, which is no symbol'),
    ('00000000-0000-0000-0000-0000006630c1', 'SEM-7K3M-9QRT-2VWX', 'another address'),
    ('00000000-0000-0000-0000-0000006630a2', 'SEM-A1B2-C3D4-E5F6',
     'a teacher who did not start the workspace'),
    ('00000000-0000-0000-0000-0000006630a3', 'SEM-A1B2-C3D4-E5F6', 'a student'),
    ('00000000-0000-0000-0000-0000006630d1', 'SEM-A1B2-C3D4-E5F6', 'an account with no role'),
    ('00000000-0000-0000-0000-0000006630b1', 'SEM-3333-4444-5555',
     'a workspace with a live subscription'),
    ('00000000-0000-0000-0000-0000006630a1', 'SEM-DDDD-EEEE-FFFF', 'an expired code'),
    ('00000000-0000-0000-0000-000000663999', 'SEM-A1B2-C3D4-E5F6', 'an account that does not exist')
  ) as refusal (u, c, why);

select throws_ok(
  $$ select * from public.check_offer_code('00000000-0000-0000-0000-0000006630a1', null) $$,
  'PT403', 'this code cannot be used', 'no code'
);

select is(
  (select revoked from public.revoke_offer_code(pg_temp.id_of('revoked'), null)),
  1, 'revoking by id revokes the code'
);

select throws_ok(
  $$ select * from public.check_offer_code('00000000-0000-0000-0000-0000006630a1',
                                           'SEM-6666-7777-8888') $$,
  'PT403', 'this code cannot be used', 'a revoked code'
);

-- ---------------------------------------------------------------------------
-- 4. Granting
-- ---------------------------------------------------------------------------

select is(
  public.grant_semester('00000000-0000-0000-0000-000000663f0a', pg_temp.id_of('fay'),
                        'cs_test_663A'),
  'granted', 'a paid Checkout grants the pass'
);

select results_eq(
  $$ select kind, plan, teacher_cap, expires_at = now() + interval '5 months', revoked_at is null,
            granted_by = 'offer_code:' || pg_temp.id_of('fay')::text
       from public.access_grants
      where source_ref = 'cs_test_663A' $$,
  $$ values ('semester', 'team', 5, true, true, true) $$,
  'one semester grant: Team, 5 teachers, five months from now, the session as source_ref'
);

select results_eq(
  $$ select used_at = now(), used_by, used_org, checkout_session_id
       from private.offer_codes where id = pg_temp.id_of('fay') $$,
  $$ values (true, '00000000-0000-0000-0000-0000006630a1'::uuid,
             '00000000-0000-0000-0000-000000663f0a'::uuid, 'cs_test_663A') $$,
  'the code is marked used, by the workspace''s founder, for the workspace and the session'
);

select is(
  public.grant_semester('00000000-0000-0000-0000-000000663f0a', pg_temp.id_of('fay'),
                        'cs_test_663A'),
  'already_granted', 'the same session again is a no-op'
);

select is(
  (select count(*)::integer from public.access_grants
    where org_id = '00000000-0000-0000-0000-000000663f0a' and kind = 'semester'),
  1, 'still one grant'
);

select throws_ok(
  $$ select * from public.check_offer_code('00000000-0000-0000-0000-0000006630a1',
                                           'SEM-7K3M-9QRT-2VWX') $$,
  'PT403', 'this code cannot be used', 'a used code'
);

select is(
  (select row(p.plan, p.teacher_cap, p.source)::text
     from private.org_plan('00000000-0000-0000-0000-000000663f0a') p),
  '(team,5,semester)', 'the workspace''s plan is the pass''s'
);

-- Ann extends an open pass: five months from where it ends, not from now.
select is(
  public.grant_semester('00000000-0000-0000-0000-000000663f0c', pg_temp.id_of('ann'),
                        'cs_test_663C'),
  'granted', 'a workspace with an open pass gets another'
);

select results_eq(
  $$ select plan, teacher_cap, expires_at
       from public.access_grants
      where org_id = '00000000-0000-0000-0000-000000663f0c' and kind = 'semester'
        and revoked_at is null $$,
  $$ values ('individual', 1, '2027-03-01 07:00:00+00'::timestamptz + interval '5 months') $$,
  'one open grant, extended from the old one''s end, on the new code''s plan'
);

select ok(
  (select revoked_at = now() from public.access_grants where source_ref = 'cs_test_663earlierC'),
  'the grant it extends is closed, not deleted'
);

-- Eve's pass has run out: the new one starts now.
select is(
  public.grant_semester('00000000-0000-0000-0000-000000663f0e', pg_temp.id_of('eve'),
                        'cs_test_663E'),
  'granted', 'a workspace whose pass ran out gets a new one'
);

select results_eq(
  $$ select plan, teacher_cap, expires_at = now() + interval '5 months'
       from public.access_grants
      where org_id = '00000000-0000-0000-0000-000000663f0e' and kind = 'semester'
        and revoked_at is null $$,
  $$ values ('team', 5, true) $$,
  'five months from now, not from the end that has passed'
);

-- Two Checkouts paid for one unbound code: the money is taken, so both grant; the code keeps
-- its first use.
select is(
  public.grant_semester('00000000-0000-0000-0000-000000663f0a', pg_temp.id_of('race'),
                        'cs_test_663R1'),
  'granted', 'the first payment for a code grants'
);
select is(
  public.grant_semester('00000000-0000-0000-0000-000000663f0e', pg_temp.id_of('race'),
                        'cs_test_663R2'),
  'granted', 'a second payment for the same code grants too'
);
select results_eq(
  $$ select used_org, checkout_session_id from private.offer_codes
      where id = pg_temp.id_of('race') $$,
  $$ values ('00000000-0000-0000-0000-000000663f0a'::uuid, 'cs_test_663R1') $$,
  'the code keeps its first use'
);

select throws_ok(
  $$ select public.grant_semester('00000000-0000-0000-0000-000000663f0a',
                                  '00000000-0000-0000-0000-000000663999', 'cs_test_663X') $$,
  'P0002', null, 'an unknown code id raises'
);

select throws_ok(
  $$ select public.grant_semester('00000000-0000-0000-0000-000000663999', pg_temp.id_of('open'),
                                  'cs_test_663Y') $$,
  'P0002', null, 'an unknown workspace raises'
);

select throws_ok(
  $$ select public.grant_semester('00000000-0000-0000-0000-000000663f0a', pg_temp.id_of('open'),
                                  'pi_663') $$,
  '22023', null, 'a reference that is not a Checkout Session raises'
);

-- ---------------------------------------------------------------------------
-- 5. Listing and revoking
-- ---------------------------------------------------------------------------

select results_eq(
  $$ select l.state, l.workspace_name, l.grant_active
       from public.list_offer_codes() l
      where l.id in (pg_temp.id_of('fay'), pg_temp.id_of('open'), pg_temp.id_of('revoked'))
      order by l.state $$,
  $$ values ('pending', null::text, false), ('revoked', null, false),
            ('used', 'Offer A 663', true) $$,
  'list: each code''s state, the workspace it was used for, whether its pass is on'
);

select is(
  (select state from public.list_offer_codes() where offer = 'team_semester' and email is null
      and created_by = 'pgtap' and expires_at < now()),
  'expired', 'list: an unused code past its date is expired'
);

select ok(
  not exists (
    select 1 from information_schema.routines r
      join information_schema.parameters p on p.specific_name = r.specific_name
     where r.routine_schema = 'public' and r.routine_name = 'list_offer_codes'
       and p.parameter_mode = 'OUT' and p.parameter_name like '%hash%'),
  'list: never the digest'
);

select is(
  (select revoked from public.revoke_offer_code(null, pg_temp.digest('SEM-HJKM-NPQR-STVW'))),
  0, 'a used code is not revoked: it has done its work'
);

select is(
  (select revoked from public.revoke_offer_code(null, pg_temp.digest('SEM-6666-7777-8888'))),
  0, 'revoking again revokes nothing'
);

select is(
  (select revoked from public.revoke_offer_code(null, pg_temp.digest('SEM-DDDD-EEEE-FFFF'))),
  1, 'revoking by digest revokes the code'
);

-- ---------------------------------------------------------------------------
-- 6. Clients
-- ---------------------------------------------------------------------------

set local role authenticated;
select set_config('request.jwt.claims',
                  '{"sub": "00000000-0000-0000-0000-0000006630a1", "role": "authenticated"}',
                  true);

select throws_ok(
  $$ select * from public.check_offer_code('00000000-0000-0000-0000-0000006630a1',
                                           'SEM-A1B2-C3D4-E5F6') $$,
  '42501', null, 'a signed-in founder cannot check a code through the Data API'
);

select throws_ok(
  $$ select public.grant_semester('00000000-0000-0000-0000-000000663f0a', null, 'cs_test_663Z') $$,
  '42501', null, 'nor grant a pass'
);

reset role;

select * from finish();
rollback;
