-- The private session channel (#149): who Realtime lets into `live:<session id>`, who may read a
-- session's public state over `postgres_changes`, and the broadcast the database sends there each
-- time that state is written (20261215030000_live_state_broadcast.sql).
--
-- Realtime authorizes a private channel by querying `realtime.messages` as the socket's role, with
-- the socket's JWT claims in `request.jwt.claims` and the channel's topic in `realtime.topic`, and
-- rolling the query back. The tests below do the same thing by hand: the claims are exactly the
-- ones `src/lib/supabase/channelToken.ts` mints, and the topic is `liveTopic(sessionId)`.
--
-- Runs with `pnpm exec supabase test db`. Uses its own fixture ids so it never counts the seed's.
begin;
create extension if not exists pgtap with schema extensions;
select plan(43);

-- ---------------------------------------------------------------------------
-- Fixtures, as the superuser
-- ---------------------------------------------------------------------------

insert into auth.users (id, email, aud, role)
values
  ('00000000-0000-0000-0000-0000001490aa', 'chan-host@example.test', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000001490bb', 'chan-other@example.test', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000001490cc', 'chan-student@example.test', 'authenticated', 'authenticated');

-- #204: the sign-up trigger grants no role, so make these accounts instructors in the seeded
-- org explicitly, where the trigger used to put them.
update public.profiles
  set org_id = (select id from public.orgs order by created_at, id limit 1), role = 'instructor'
  where id in ('00000000-0000-0000-0000-0000001490aa',
               '00000000-0000-0000-0000-0000001490bb',
               '00000000-0000-0000-0000-0000001490cc');

-- BB authors in a second org; CC is a student account in the host's org, so the "author" half of
-- the host policy is exercised as well as the org half.
insert into public.orgs (id, name) values ('00000000-0000-0000-0000-0000001490f2', 'Other channels');
update public.profiles set org_id = '00000000-0000-0000-0000-0000001490f2'
  where id = '00000000-0000-0000-0000-0000001490bb';
update public.profiles set role = 'student' where id = '00000000-0000-0000-0000-0000001490cc';

-- Two sessions in the host's org: A, which the participant joined, and B, which they did not.
insert into public.sessions (id, org_id, host_id, title, code)
  select v.id, p.org_id, p.id, v.title, v.code
  from public.profiles p,
       (values ('00000000-0000-0000-0000-0000001490a1'::uuid, 'Room A', 'PRV234'),
               ('00000000-0000-0000-0000-0000001490b1'::uuid, 'Room B', 'PRV235')) as v (id, title, code)
  where p.id = '00000000-0000-0000-0000-0000001490aa';

-- One presence and one broadcast message per room, as Realtime writes them, so a select has
-- something to find. Realtime checks `broadcast` when a socket joins with presence off, which is
-- how a phone joins since #426; `presence` is the roster.
insert into realtime.messages (topic, extension, private)
values
  ('live:00000000-0000-0000-0000-0000001490a1', 'presence', true),
  ('live:00000000-0000-0000-0000-0000001490b1', 'presence', true),
  ('live:00000000-0000-0000-0000-0000001490a1', 'broadcast', true),
  ('live:00000000-0000-0000-0000-0000001490b1', 'broadcast', true);

-- Whether a policy lets this socket see anything of the room it is joining: 1 or 0. Whether, not
-- how much, because a participant's own `track` below adds a row of its own.
create function pg_temp.visible_here() returns integer
language sql as $$
  select (exists (select 1 from realtime.messages
                   where topic = realtime.topic() and extension = 'presence'))::int;
$$;

-- What `mintChannelToken` puts in a participant's token for session A.
create function pg_temp.as_participant_of_a() returns void
language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'role', 'anon',
    'sub', '00000000-0000-0000-0000-0000001490dd',
    'live_session_id', '00000000-0000-0000-0000-0000001490a1',
    'iat', 1, 'exp', 4102444800)::text, true);
$$;

create function pg_temp.topic(session uuid) returns void
language sql as $$ select set_config('realtime.topic', 'live:' || session::text, true); $$;

-- Whether this socket may join the room with presence off (#426): the check Realtime makes then.
create function pg_temp.joinable_here() returns integer
language sql as $$
  select (exists (select 1 from realtime.messages
                   where topic = realtime.topic() and extension = 'broadcast'))::int;
$$;

grant execute on function pg_temp.visible_here() to anon, authenticated;
grant execute on function pg_temp.joinable_here() to anon, authenticated;
grant execute on function pg_temp.as_participant_of_a() to anon, authenticated;
grant execute on function pg_temp.topic(uuid) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- A participant of session A
-- ---------------------------------------------------------------------------

set local role anon;
select pg_temp.as_participant_of_a();

select pg_temp.topic('00000000-0000-0000-0000-0000001490a1');
select is(pg_temp.joinable_here(), 1, 'a participant of A may join A''s channel');
select is(pg_temp.visible_here(), 0,
  'a participant of A does not read A''s roster: only the host does (#426)');
select lives_ok(
  $$ insert into realtime.messages (topic, extension, private)
     values ('live:00000000-0000-0000-0000-0000001490a1', 'presence', true) $$,
  'a participant of A may track their presence in A'
);
select is(pg_temp.visible_here(), 0,
  'and having tracked, still reads nobody else''s presence (#426)');
select throws_ok(
  $$ insert into realtime.messages (topic, extension, private)
     values ('live:00000000-0000-0000-0000-0000001490a1', 'broadcast', true) $$,
  '42501', null,
  'a participant may not broadcast, even in their own room'
);
-- Nobody but the database sends the room's state (20261215030000_live_state_broadcast.sql): a
-- phone that could would move every screen in the room.
select throws_ok(
  $$ insert into realtime.messages (topic, extension, event, payload, private)
     values ('live:00000000-0000-0000-0000-0000001490a1', 'broadcast', 'state',
             '{"status":"ended","version":9223372036854775807}', true) $$,
  '42501', null,
  'a participant may not send a state broadcast on their own room''s topic'
);

select pg_temp.topic('00000000-0000-0000-0000-0000001490b1');
select is(pg_temp.joinable_here(), 0, 'a participant of A may NOT join B''s channel');
select throws_ok(
  $$ insert into realtime.messages (topic, extension, private)
     values ('live:00000000-0000-0000-0000-0000001490b1', 'presence', true) $$,
  '42501', null,
  'a participant of A may NOT put a name in B''s roster'
);

select set_config('realtime.topic', 'room-1', true);
select is(pg_temp.joinable_here(), 0, 'a participant token opens no topic but its own');

reset role;

-- ---------------------------------------------------------------------------
-- The publishable key alone: no claim, which is what knowing a session id used to be enough for
-- ---------------------------------------------------------------------------

set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select pg_temp.topic('00000000-0000-0000-0000-0000001490a1');
select is(pg_temp.joinable_here(), 0, 'the publishable key alone joins no session''s channel');
select throws_ok(
  $$ insert into realtime.messages (topic, extension, private)
     values ('live:00000000-0000-0000-0000-0000001490a1', 'presence', true) $$,
  '42501', null,
  'the publishable key alone cannot forge a name into a roster'
);

-- A token whose claim names A but whose topic is written differently is still not A.
select pg_temp.as_participant_of_a();
select set_config('realtime.topic', 'LIVE:00000000-0000-0000-0000-0000001490a1', true);
select is(pg_temp.joinable_here(), 0, 'the topic must match exactly');
reset role;

-- ---------------------------------------------------------------------------
-- Hosts
-- ---------------------------------------------------------------------------

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000001490aa","role":"authenticated"}', true);
select pg_temp.topic('00000000-0000-0000-0000-0000001490a1');
select is(pg_temp.visible_here(), 1, 'the host may watch their session''s channel');
select pg_temp.topic('00000000-0000-0000-0000-0000001490b1');
select is(pg_temp.visible_here(), 1, 'an author may watch any session in their own org');
select throws_ok(
  $$ insert into realtime.messages (topic, extension, private)
     values ('live:00000000-0000-0000-0000-0000001490b1', 'presence', true) $$,
  '42501', null,
  'a host watches the roster and is never in it'
);
select pg_temp.topic('00000000-0000-0000-0000-0000001490a1');
select throws_ok(
  $$ insert into realtime.messages (topic, extension, private)
     values ('live:00000000-0000-0000-0000-0000001490a1', 'broadcast', true) $$,
  '42501', null,
  'a host may not broadcast on their own session''s topic'
);
select throws_ok(
  $$ insert into realtime.messages (topic, extension, event, payload, private)
     values ('live:00000000-0000-0000-0000-0000001490a1', 'broadcast', 'state',
             '{"status":"ended","version":9223372036854775807}', true) $$,
  '42501', null,
  'a host may not send a state broadcast either: only the database does'
);
select set_config('realtime.topic', 'live:not-a-uuid', true);
select lives_ok($$ select pg_temp.visible_here() $$, 'a malformed topic is refused, not an error');
select is(pg_temp.visible_here(), 0, 'a malformed topic names no session');

select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000001490bb","role":"authenticated"}', true);
select pg_temp.topic('00000000-0000-0000-0000-0000001490a1');
select is(pg_temp.visible_here(), 0, 'an author in another org may NOT watch the session');

select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000001490cc","role":"authenticated"}', true);
select is(pg_temp.visible_here(), 0, 'a signed-in student in the same org may NOT watch it either');
reset role;

-- ---------------------------------------------------------------------------
-- The session's public state over `postgres_changes`
-- ---------------------------------------------------------------------------

-- #178 dropped the original `using (true)` policy (`20261013000000_drop_open_state_policy`),
-- the last step of #149's rollout. Only the two scoped policies are left; a new policy on this
-- table has to change this test on purpose.
select policies_are(
  'live', 'session_public_state',
  array[
    'a participant reads their own session''s public state',
    'an author reads the public state of their org''s sessions'
  ],
  'the public state carries the two scoped policies and no open one'
);

set local role anon;
select pg_temp.as_participant_of_a();
select results_eq(
  $$ select session_id from live.session_public_state
      where session_id in ('00000000-0000-0000-0000-0000001490a1',
                           '00000000-0000-0000-0000-0000001490b1') $$,
  $$ values ('00000000-0000-0000-0000-0000001490a1'::uuid) $$,
  'a participant of A reads A''s public state and not B''s'
);
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select is(
  (select count(*)::int from live.session_public_state),
  0,
  'the publishable key alone reads no session''s public state'
);
reset role;

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000001490aa","role":"authenticated"}', true);
select is(
  (select count(*)::int from live.session_public_state
    where session_id in ('00000000-0000-0000-0000-0000001490a1',
                         '00000000-0000-0000-0000-0000001490b1')),
  2,
  'an author reads the public state of their org''s sessions'
);
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000001490bb","role":"authenticated"}', true);
select is(
  (select count(*)::int from live.session_public_state
    where session_id in ('00000000-0000-0000-0000-0000001490a1',
                         '00000000-0000-0000-0000-0000001490b1')),
  0,
  'an author in another org reads none of them'
);
reset role;

-- ---------------------------------------------------------------------------
-- The public state by broadcast (20261215030000_live_state_broadcast.sql)
-- ---------------------------------------------------------------------------

-- Each write of a session's public state row is sent, once, as a broadcast with event `state` on
-- the session's private topic. Counted from here, so the fixtures' own writes are not.
create temporary table sent_before as
  select count(*)::int as n from realtime.messages
   where topic = 'live:00000000-0000-0000-0000-0000001490a1' and event = 'state';

-- A host choosing a time: a write of the mirror the phones are shown.
update public.sessions set timer_seconds = 30 where id = '00000000-0000-0000-0000-0000001490a1';

select is(
  (select count(*)::int from realtime.messages
    where topic = 'live:00000000-0000-0000-0000-0000001490a1' and event = 'state')
    - (select n from sent_before),
  1,
  'a write of the public state sends one broadcast on the session''s topic'
);
select is(
  (select count(*)::int from realtime.messages
    where topic = 'live:00000000-0000-0000-0000-0000001490b1' and event = 'state'
      and payload ->> 'timer_seconds' = '30'),
  0,
  'and nothing on another session''s topic'
);
-- `realtime.send` adds an `id` of its own to the stored payload, so the row is compared without it
-- and without the order number; the two extra keys are checked on their own below.
select results_eq(
  $$ select payload - 'version' - 'id' from realtime.messages
      where topic = 'live:00000000-0000-0000-0000-0000001490a1' and event = 'state'
        and payload ->> 'timer_seconds' = '30' $$,
  $$ select to_jsonb(m) from live.session_public_state m
      where m.session_id = '00000000-0000-0000-0000-0000001490a1' $$,
  'the broadcast carries the public state row as written'
);
select is(
  (select bool_and(extension = 'broadcast' and private) from realtime.messages
    where topic like 'live:00000000-0000-0000-0000-0000001490%' and event = 'state'),
  true,
  'as a broadcast on the private channel'
);
-- Only the mirror's own columns and the order number: no key, no rationale, no item id, no org,
-- no host and no join code. A column added to the mirror has to be added here on purpose.
select is_empty(
  $$ select k from realtime.messages, jsonb_object_keys(payload) k
      where topic like 'live:00000000-0000-0000-0000-0000001490%' and event = 'state'
        and k not in ('session_id', 'status', 'item_position', 'item_count', 'reveal',
                      'item_ends_at', 'updated_at', 'timer_seconds', 'timer_remaining_ms',
                      'participant_count', 'version', 'id') $$,
  'the broadcast carries nothing but the public state, its order and the message id'
);
select set_eq(
  $$ select k from realtime.messages, jsonb_object_keys(payload) k
      where topic = 'live:00000000-0000-0000-0000-0000001490a1' and event = 'state'
        and payload ->> 'timer_seconds' = '30'
     except
     select jsonb_object_keys(to_jsonb(m)) from live.session_public_state m
      where m.session_id = '00000000-0000-0000-0000-0000001490a1' $$,
  array['id', 'version'],
  'the only keys beyond the public state row are the message id and the order number'
);

update public.sessions set timer_seconds = 60 where id = '00000000-0000-0000-0000-0000001490a1';
select cmp_ok(
  (select (payload ->> 'version')::bigint from realtime.messages
    where topic = 'live:00000000-0000-0000-0000-0000001490a1' and event = 'state'
      and payload ->> 'timer_seconds' = '60'),
  '>',
  (select (payload ->> 'version')::bigint from realtime.messages
    where topic = 'live:00000000-0000-0000-0000-0000001490a1' and event = 'state'
      and payload ->> 'timer_seconds' = '30'),
  'a later write carries a larger version, so a client can drop one that arrives late'
);

-- Who hears it is who could already read the row: the `realtime.messages` select policies.
set local role anon;
select pg_temp.as_participant_of_a();
select pg_temp.topic('00000000-0000-0000-0000-0000001490a1');
select cmp_ok(
  (select count(*)::int from realtime.messages
    where topic = realtime.topic() and event = 'state'),
  '>', 0,
  'a participant of A reads A''s state broadcasts'
);
select pg_temp.topic('00000000-0000-0000-0000-0000001490b1');
select is(
  (select count(*)::int from realtime.messages where topic = realtime.topic() and event = 'state'),
  0,
  'a participant of A reads none of B''s'
);
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select pg_temp.topic('00000000-0000-0000-0000-0000001490a1');
select is(
  (select count(*)::int from realtime.messages where topic = realtime.topic() and event = 'state'),
  0,
  'the publishable key alone reads none'
);
reset role;

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000001490bb","role":"authenticated"}', true);
select pg_temp.topic('00000000-0000-0000-0000-0000001490a1');
select is(
  (select count(*)::int from realtime.messages where topic = realtime.topic() and event = 'state'),
  0,
  'an author in another org reads none'
);
reset role;

-- A send that fails never fails the write. The sequence that orders the broadcasts is made to
-- fail (no further value), inside the send's own guard; ALTER SEQUENCE is rolled back with the
-- rest of this file, where `setval` would not be.
do $$
begin
  execute format('alter sequence private.live_state_broadcast_seq maxvalue %s',
                 (select last_value from private.live_state_broadcast_seq));
end;
$$;
select lives_ok(
  $$ update public.sessions set timer_seconds = 45
      where id = '00000000-0000-0000-0000-0000001490a1' $$,
  'a write whose broadcast fails still succeeds'
);
select is(
  (select timer_seconds from live.session_public_state
    where session_id = '00000000-0000-0000-0000-0000001490a1'),
  45,
  'and the public state is written'
);

-- ---------------------------------------------------------------------------
-- The helper, and what stays unexposed
-- ---------------------------------------------------------------------------

select is(
  private.live_topic_session('live:00000000-0000-0000-0000-0000001490a1'),
  '00000000-0000-0000-0000-0000001490a1'::uuid,
  'live_topic_session reads the session id out of a topic'
);
select is(private.live_topic_session('live:nope'), null, 'and nothing out of anything else');
select is(
  has_function_privilege('anon', 'private.live_topic_session(text)', 'execute'),
  false,
  'anon cannot call the helper directly'
);
select is(
  has_table_privilege('anon', 'live.session_public_state', 'insert'),
  false,
  'nobody but the mirror trigger writes the public state'
);

select * from finish();
rollback;
