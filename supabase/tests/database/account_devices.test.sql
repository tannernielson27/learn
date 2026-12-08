-- Signed-in devices (#705): public.list_my_sessions() and public.end_my_session(uuid).
-- A lists only A's live sessions; A cannot end B's session or the session A is calling with;
-- ending one of A's other sessions takes its refresh tokens with it; anon is refused.
begin;
create extension if not exists pgtap with schema extensions;
select plan(26);

-- ---------------------------------------------------------------------------
-- Fixtures: two accounts, A with three sessions (one expired), B with one
-- ---------------------------------------------------------------------------

insert into auth.users (id, email, aud, role, raw_app_meta_data, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000705aaa', 'devices-a@example.test', 'authenticated',
   'authenticated', '{}', '{}'),
  ('00000000-0000-0000-0000-000000705bbb', 'devices-b@example.test', 'authenticated',
   'authenticated', '{}', '{}');

insert into auth.sessions (id, user_id, created_at, updated_at, refreshed_at, user_agent, not_after)
values
  -- A1: the session A calls with in every test below.
  ('00000000-0000-0000-0000-0000007050a1', '00000000-0000-0000-0000-000000705aaa',
   now() - interval '3 days', now() - interval '1 minute', null, 'agent-a1', null),
  -- A2: another of A's devices, refreshed an hour ago.
  ('00000000-0000-0000-0000-0000007050a2', '00000000-0000-0000-0000-000000705aaa',
   now() - interval '10 days', now() - interval '2 days',
   (now() - interval '1 hour') at time zone 'UTC', 'agent-a2', null),
  -- A3: time-boxed and past it, so it is not a signed-in device.
  ('00000000-0000-0000-0000-0000007050a3', '00000000-0000-0000-0000-000000705aaa',
   now() - interval '40 days', now() - interval '39 days', null, 'agent-a3',
   now() - interval '1 day'),
  -- B1: someone else's.
  ('00000000-0000-0000-0000-0000007050b1', '00000000-0000-0000-0000-000000705bbb',
   now() - interval '1 day', now() - interval '1 day', null, 'agent-b1', null);

insert into auth.refresh_tokens (token, user_id, session_id, revoked) values
  ('pgtap-705-a2-1', '00000000-0000-0000-0000-000000705aaa',
   '00000000-0000-0000-0000-0000007050a2', false),
  ('pgtap-705-a2-2', '00000000-0000-0000-0000-000000705aaa',
   '00000000-0000-0000-0000-0000007050a2', true),
  ('pgtap-705-b1-1', '00000000-0000-0000-0000-000000705bbb',
   '00000000-0000-0000-0000-0000007050b1', false);

-- ---------------------------------------------------------------------------
-- 1-6. Shape and privileges
-- ---------------------------------------------------------------------------

select ok(
  to_regprocedure('public.list_my_sessions()') is not null
    and to_regprocedure('public.end_my_session(uuid)') is not null,
  'both functions exist'
);

select ok(
  (select bool_and(p.prosecdef and p.proconfig @> array['search_path=""'])
     from pg_proc p
    where p.oid in ('public.list_my_sessions()'::regprocedure,
                    'public.end_my_session(uuid)'::regprocedure)),
  'both are security definer with an empty search_path'
);

select ok(
  has_function_privilege('authenticated', 'public.list_my_sessions()', 'execute')
    and has_function_privilege('authenticated', 'public.end_my_session(uuid)', 'execute'),
  'a signed-in user may call both'
);

select ok(
  not has_function_privilege('anon', 'public.list_my_sessions()', 'execute')
    and not has_function_privilege('anon', 'public.end_my_session(uuid)', 'execute'),
  'anon may call neither'
);

select ok(
  not has_function_privilege('service_role', 'public.list_my_sessions()', 'execute')
    and not has_function_privilege('service_role', 'public.end_my_session(uuid)', 'execute'),
  'the service role may call neither'
);

select is(
  (select pg_get_function_result('public.list_my_sessions()'::regprocedure)),
  'TABLE(id uuid, created_at timestamp with time zone, refreshed_at timestamp with time zone, user_agent text)',
  'the list returns id, created_at, refreshed_at and user_agent, and nothing else'
);

-- ---------------------------------------------------------------------------
-- 7-12. As A, on session A1: the list
-- ---------------------------------------------------------------------------

set local role authenticated;
select set_config(
  'request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000705aaa","role":"authenticated","session_id":"00000000-0000-0000-0000-0000007050a1"}',
  true
);

select is(
  (select array_agg(s.id order by s.id) from public.list_my_sessions() s),
  array['00000000-0000-0000-0000-0000007050a1', '00000000-0000-0000-0000-0000007050a2']::uuid[],
  'A sees A''s two live sessions: not the expired one, not B''s'
);

select ok(
  not exists (
    select 1 from public.list_my_sessions() s
     where s.id = '00000000-0000-0000-0000-0000007050b1'
  ),
  'B''s session is not in A''s list'
);

select is(
  (select s.user_agent from public.list_my_sessions() s
    where s.id = '00000000-0000-0000-0000-0000007050a2'),
  'agent-a2',
  'each row carries its user agent'
);

select ok(
  (select abs(extract(epoch from (s.refreshed_at - (now() - interval '1 hour')))) < 5
     from public.list_my_sessions() s
    where s.id = '00000000-0000-0000-0000-0000007050a2'),
  'refreshed_at is the UTC refresh time, as timestamptz'
);

select ok(
  (select abs(extract(epoch from (s.refreshed_at - (now() - interval '1 minute')))) < 5
     from public.list_my_sessions() s
    where s.id = '00000000-0000-0000-0000-0000007050a1'),
  'a session never refreshed falls back to updated_at'
);

select is(
  (select s.id from public.list_my_sessions() s limit 1),
  '00000000-0000-0000-0000-0000007050a1'::uuid,
  'the most recently active session comes first'
);

-- ---------------------------------------------------------------------------
-- 13-21. As A, on session A1: ending sessions
-- ---------------------------------------------------------------------------

select is(
  public.end_my_session('00000000-0000-0000-0000-0000007050b1'),
  'not_found',
  'A cannot end B''s session: it reads as not found'
);

select is(
  public.end_my_session('00000000-0000-0000-0000-0000007050a1'),
  'current',
  'A cannot end the session A is calling with'
);

select is(
  public.end_my_session('00000000-0000-0000-0000-000000705fff'),
  'not_found',
  'a session that does not exist is not found'
);

select is(
  public.end_my_session(null),
  'not_found',
  'a null id ends nothing'
);

select is(
  public.end_my_session('00000000-0000-0000-0000-0000007050a2'),
  'ended',
  'A ends one of A''s other sessions'
);

select is(
  public.end_my_session('00000000-0000-0000-0000-0000007050a2'),
  'not_found',
  'ending it again finds nothing'
);

-- A token with no session claim cannot prove which session is its own, so it ends none.
select set_config(
  'request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000705aaa","role":"authenticated"}',
  true
);
select is(
  public.end_my_session('00000000-0000-0000-0000-0000007050a3'),
  'current',
  'with no session claim, nothing is ended'
);

-- Read the rows as the owner of the tables.
reset role;

select is(
  (select array_agg(s.id order by s.id) from auth.sessions s
    where s.id::text like '00000000-0000-0000-0000-0000007050%'),
  array['00000000-0000-0000-0000-0000007050a1', '00000000-0000-0000-0000-0000007050a3',
        '00000000-0000-0000-0000-0000007050b1']::uuid[],
  'only A2 is gone: A''s current session, A3 and B''s session remain'
);

select is(
  (select array_agg(r.token::text order by r.token) from auth.refresh_tokens r
    where r.token like 'pgtap-705-%'),
  array['pgtap-705-b1-1'],
  'A2''s refresh tokens went with it, and B''s remain'
);

-- ---------------------------------------------------------------------------
-- 22-26. Refused callers
-- ---------------------------------------------------------------------------

set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);

select throws_ok(
  $$ select * from public.list_my_sessions() $$,
  '42501', null, 'a token with no user is refused at list_my_sessions'
);

select throws_ok(
  $$ select public.end_my_session('00000000-0000-0000-0000-0000007050b1') $$,
  '42501', null, 'a token with no user is refused at end_my_session'
);

set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);

select throws_ok(
  $$ select * from public.list_my_sessions() $$,
  '42501', null, 'a signed-out visitor is refused at list_my_sessions'
);

select throws_ok(
  $$ select public.end_my_session('00000000-0000-0000-0000-0000007050b1') $$,
  '42501', null, 'a signed-out visitor is refused at end_my_session'
);

reset role;

select ok(
  exists (select 1 from auth.sessions where id = '00000000-0000-0000-0000-0000007050b1'),
  'B''s session is still there after every refused call'
);

select * from finish();
rollback;
