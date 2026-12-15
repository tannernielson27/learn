-- A live answer in two round trips (20261215020000_live_submit_begin.sql):
-- `public.begin_live_submission`, which matches a participant's token as `resume_participant`
-- does, answers with `begin_session_submission` and reads the item row it names, in the one call
-- `POST /api/live/submit` now makes before scoring.
--
-- What is held here is what only the database can hold: who may call it, that a token is matched
-- before anything is charged or read, that it answers what the separate calls answered, and that
-- `last_seen_at` is left alone. That the route answers the same refusals as before, and that no
-- key leaves it, is held on the response bytes in src/lib/liveSupabase/submitRoute.test.ts.
-- Runs with `pnpm test:db`. Uses its own fixture ids so it never counts the seed's.
begin;
create extension if not exists pgtap with schema extensions;
select plan(18);

-- ---------------------------------------------------------------------------
-- Fixtures, as the superuser
-- ---------------------------------------------------------------------------

insert into auth.users (id, email, aud, role)
values ('00000000-0000-0000-0000-0000012150aa', 'submit-begin-host@example.test',
        'authenticated', 'authenticated');

-- #204: the sign-up trigger grants no role, so make this account an instructor in the seeded org
-- explicitly.
update public.profiles
  set org_id = (select id from public.orgs order by created_at, id limit 1), role = 'instructor'
  where id in ('00000000-0000-0000-0000-0000012150aa');

insert into public.item_banks (id, org_id, name)
  select '00000000-0000-0000-0000-0000012150b1', org_id, 'Submit begin bank'
  from public.profiles where id = '00000000-0000-0000-0000-0000012150aa';

insert into public.items (id, bank_id, org_id, type, status, content, answer_key, scoring)
  select v.id, '00000000-0000-0000-0000-0000012150b1', p.org_id, 'multiple_choice', 'published',
         jsonb_build_object('id', v.ref), jsonb_build_object('correctOptionId', v.correct), '{}'
  from public.profiles p,
       (values ('00000000-0000-0000-0000-0000012150e1'::uuid, 'itm-one', 'opt_a'),
               ('00000000-0000-0000-0000-0000012150e2'::uuid, 'itm-two', 'opt_b'))
         as v (id, ref, correct)
  where p.id = '00000000-0000-0000-0000-0000012150aa';

-- A room the host leads, and another beside it.
insert into public.sessions (id, org_id, host_id, bank_id, title, code, item_set)
  select '00000000-0000-0000-0000-0000012150d1', p.org_id, p.id,
         '00000000-0000-0000-0000-0000012150b1', 'Led', 'SUB472',
         '["00000000-0000-0000-0000-0000012150e1",
           "00000000-0000-0000-0000-0000012150e2"]'::jsonb
  from public.profiles p where p.id = '00000000-0000-0000-0000-0000012150aa';

insert into public.sessions (id, org_id, host_id, bank_id, title, code, item_set)
  select '00000000-0000-0000-0000-0000012150d2', p.org_id, p.id,
         '00000000-0000-0000-0000-0000012150b1', 'Other', 'SUB473',
         '["00000000-0000-0000-0000-0000012150e2"]'::jsonb
  from public.profiles p where p.id = '00000000-0000-0000-0000-0000012150aa';

-- Ada (...11) and Grace (...12) in the led room, Gil (...21) in the other, each with a secret
-- this file knows. `join_session` draws its own, which a test cannot present.
insert into public.participants (id, session_id, org_id, display_name, rejoin_hash)
  select v.id, s.id, s.org_id, v.name, extensions.digest(v.secret, 'sha256')
  from (values
         ('00000000-0000-0000-0000-000001215011'::uuid,
          '00000000-0000-0000-0000-0000012150d1'::uuid, 'Ada', 'secret-ada'),
         ('00000000-0000-0000-0000-000001215012'::uuid,
          '00000000-0000-0000-0000-0000012150d1'::uuid, 'Grace', 'secret-grace'),
         ('00000000-0000-0000-0000-000001215021'::uuid,
          '00000000-0000-0000-0000-0000012150d2'::uuid, 'Gil', 'secret-gil'))
         as v (id, room, name, secret)
  join public.sessions s on s.id = v.room;

-- So a touch would show: `resume_participant` sets this to now() on every call.
update public.participants set last_seen_at = now() - interval '1 hour'
 where id = '00000000-0000-0000-0000-000001215011';

-- ---------------------------------------------------------------------------
-- Who may call it
-- ---------------------------------------------------------------------------

select has_function(
  'public', 'begin_live_submission', array['uuid', 'uuid', 'text', 'smallint'],
  'the submission route has one function to call before scoring'
);

select ok(
  not has_function_privilege('anon',
        'public.begin_live_submission(uuid, uuid, text, smallint)', 'execute')
  and not has_function_privilege('authenticated',
        'public.begin_live_submission(uuid, uuid, text, smallint)', 'execute'),
  'no browser role may execute it: it returns the item with its key'
);

select ok(
  has_function_privilege('service_role',
    'public.begin_live_submission(uuid, uuid, text, smallint)', 'execute'),
  'and this app''s own server may'
);

set local role anon;
select throws_ok(
  $$ select * from public.begin_live_submission(
       '00000000-0000-0000-0000-000001215011',
       '00000000-0000-0000-0000-0000012150d1', 'secret-ada') $$,
  '42501', null,
  'so a browser holding a real token still cannot reach it'
);
reset role;

set local role authenticated;
select throws_ok(
  $$ select * from public.begin_live_submission(
       '00000000-0000-0000-0000-000001215011',
       '00000000-0000-0000-0000-0000012150d1', 'secret-ada') $$,
  '42501', null,
  'nor a signed-in one'
);
reset role;

-- ---------------------------------------------------------------------------
-- The token is matched as resume_participant matches it, before anything is charged
-- ---------------------------------------------------------------------------

update public.sessions set status = 'running', current_position = 1
 where id = '00000000-0000-0000-0000-0000012150d1';

set local role service_role;

select is_empty(
  $$ select * from public.begin_live_submission(
       '00000000-0000-0000-0000-000001215011',
       '00000000-0000-0000-0000-0000012150d1', 'secret-wrong') $$,
  'a wrong secret answers with nothing at all'
);

select is_empty(
  $$ select * from public.resume_participant(
       '00000000-0000-0000-0000-000001215011',
       '00000000-0000-0000-0000-0000012150d1', 'secret-wrong') $$,
  'as resume_participant does'
);

select is_empty(
  $$ select * from public.begin_live_submission(
       '00000000-0000-0000-0000-000001215011',
       '00000000-0000-0000-0000-0000012150d1', null) $$,
  'and so does a missing one'
);

select is_empty(
  $$ select * from public.begin_live_submission(
       '00000000-0000-0000-0000-000001215011',
       '00000000-0000-0000-0000-0000012150d2', 'secret-ada') $$,
  'a token is for one session: the right secret opens no other room'
);

select is_empty(
  $$ select * from public.begin_live_submission(
       '00000000-0000-0000-0000-000001215011',
       '00000000-0000-0000-0000-0000012150d1', 'secret-grace') $$,
  'one participant''s secret does not make you another participant'
);

reset role;

select is(
  (select count(*)::int from private.session_submits s
    where s.participant_id = '00000000-0000-0000-0000-000001215011'),
  0,
  'no refused token was charged: nobody spends a budget that is not theirs'
);

-- ---------------------------------------------------------------------------
-- It answers what the separate calls answered
-- ---------------------------------------------------------------------------

set local role service_role;

select results_eq(
  $$ select refusal, item_position, item_id
       from public.begin_live_submission(
         '00000000-0000-0000-0000-000001215011',
         '00000000-0000-0000-0000-0000012150d1', 'secret-ada') $$,
  $$ select refusal, item_position, item_id
       from public.begin_session_submission(
         '00000000-0000-0000-0000-0000012150d1',
         '00000000-0000-0000-0000-000001215011') $$,
  'the room as begin_session_submission tells it'
);

select is(
  (select v.submit_item from public.begin_live_submission(
     '00000000-0000-0000-0000-000001215011',
     '00000000-0000-0000-0000-0000012150d1', 'secret-ada') v),
  (select jsonb_build_object(
            'type', i.type, 'cjmm_step', i.cjmm_step, 'tags', i.tags, 'version', i.version,
            'content', i.content, 'answer_key', i.answer_key, 'rationale', i.rationale,
            'scoring', i.scoring)
     from public.items i where i.id = '00000000-0000-0000-0000-0000012150e1'),
  'and the item row it names, as the route''s select of the same eight columns read it'
);

select is(
  (select v.submit_item from public.begin_live_submission(
     '00000000-0000-0000-0000-000001215011',
     '00000000-0000-0000-0000-0000012150d1', 'secret-ada') v),
  (select (v.view_items -> 0) - 'id' from public.open_session_view(
     '00000000-0000-0000-0000-000001215011',
     '00000000-0000-0000-0000-0000012150d1', 'secret-ada') v),
  'which is the row the view reads for the same item, less its id'
);

select is(
  (select v.submit_item -> 'answer_key' from public.begin_live_submission(
     '00000000-0000-0000-0000-000001215011',
     '00000000-0000-0000-0000-0000012150d1', 'secret-ada') v),
  '{"correctOptionId":"opt_a"}'::jsonb,
  'it comes back with its key, which is why only the server may call this'
);

reset role;

-- Paused: the refusal, and no item read.
update public.sessions set status = 'paused' where id = '00000000-0000-0000-0000-0000012150d1';

set local role service_role;

select results_eq(
  $$ select refusal, item_position, item_id, submit_item
       from public.begin_live_submission(
         '00000000-0000-0000-0000-000001215011',
         '00000000-0000-0000-0000-0000012150d1', 'secret-ada') $$,
  $$ values ('paused'::text, null::smallint, null::uuid, null::jsonb) $$,
  'a paused room is refused as begin_session_submission refuses it, with no item'
);

reset role;

-- ---------------------------------------------------------------------------
-- One budget with begin_session_submission
-- ---------------------------------------------------------------------------

insert into private.session_submits (participant_id, window_start, calls)
values ('00000000-0000-0000-0000-000001215012', now(), 120)
on conflict (participant_id) do update set calls = 120, window_start = now();

update public.sessions set status = 'running' where id = '00000000-0000-0000-0000-0000012150d1';

set local role service_role;

select results_eq(
  $$ select refusal, item_position, item_id, submit_item
       from public.begin_live_submission(
         '00000000-0000-0000-0000-000001215012',
         '00000000-0000-0000-0000-0000012150d1', 'secret-grace') $$,
  $$ values ('rate_limited'::text, null::smallint, null::uuid, null::jsonb) $$,
  'a spent submit limit is refused, with nothing beside the refusal'
);

reset role;

-- ---------------------------------------------------------------------------
-- What it does not write
-- ---------------------------------------------------------------------------

select ok(
  (select p.last_seen_at < now() - interval '30 minutes' from public.participants p
    where p.id = '00000000-0000-0000-0000-000001215011'),
  'none of Ada''s calls touched last_seen_at'
);

select * from finish();
rollback;
