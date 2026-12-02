-- Questions missed in a class live session join the review list (#629,
-- 20261201000200_review_from_live_sessions.sql). The pick-up the student home runs
-- (fill_review_from_assignments) also reads the student's ended class live sessions, by ADR 0015's
-- rules (private.my_live_places): only a participant row linked to the student's account, only a
-- session that has ended, only the questions the session reached, a blank counted as missed. Only a
-- question still published. A miss's time is the session's end (closed_at). Runs with
-- `pnpm exec supabase test db`. Uses its own fixture ids so it never counts the seed's rows.
begin;
create extension if not exists pgtap with schema extensions;
select plan(24);

-- ---------------------------------------------------------------------------
-- Fixtures, as the superuser
-- ---------------------------------------------------------------------------

insert into auth.users (id, email, aud, role) values
  -- T teaches NUR 629. M and G are members; G joins the class session as a guest, typing a name.
  ('00000000-0000-0000-0000-0000006290a1', 'live-review-t@example.test', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000006290d1', 'live-review-m@example.test', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000006290d2', 'live-review-g@example.test', 'authenticated', 'authenticated');

insert into public.orgs (id, name) values
  ('00000000-0000-0000-0000-0000006290a0', 'Live review A');
update public.profiles set org_id = '00000000-0000-0000-0000-0000006290a0', role = 'instructor'
 where id = '00000000-0000-0000-0000-0000006290a1';
update public.profiles set org_id = '00000000-0000-0000-0000-0000006290a0', role = 'student'
 where id in ('00000000-0000-0000-0000-0000006290d1', '00000000-0000-0000-0000-0000006290d2');

insert into public.item_banks (id, org_id, name) values
  ('00000000-0000-0000-0000-0000006290b1', '00000000-0000-0000-0000-0000006290a0', 'Live review bank');
-- Four published questions; e2 is worth 3 points, the rest 1.
insert into public.items (id, bank_id, org_id, type, status, cjmm_step, content, answer_key, scoring)
select v.id::uuid, '00000000-0000-0000-0000-0000006290b1', '00000000-0000-0000-0000-0000006290a0',
       'multiple_choice', 'published', 2, '{}', '{"correctOptionId":"a"}', v.scoring::jsonb
  from (values
    ('00000000-0000-0000-0000-0000006290e1', '{"model":"zero_one","maxPoints":1}'),
    ('00000000-0000-0000-0000-0000006290e2', '{"model":"plus_minus","maxPoints":3}'),
    ('00000000-0000-0000-0000-0000006290e3', '{"model":"zero_one","maxPoints":1}'),
    ('00000000-0000-0000-0000-0000006290e4', '{"model":"zero_one","maxPoints":1}')
  ) as v(id, scoring);

insert into public.classes (id, org_id, name) values
  ('00000000-0000-0000-0000-0000006290c1', '00000000-0000-0000-0000-0000006290a0', 'NUR 629');
insert into public.class_members (class_id, profile_id) values
  ('00000000-0000-0000-0000-0000006290c1', '00000000-0000-0000-0000-0000006290d1'),
  ('00000000-0000-0000-0000-0000006290c1', '00000000-0000-0000-0000-0000006290d2');

create temporary table fixture (label text primary key, id uuid);
grant select, insert on fixture to anon, authenticated, service_role;

create function pg_temp.act_as(account uuid) returns void
language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', account, 'role', 'authenticated')::text, true);
$$;

create function pg_temp.fx(name text) returns uuid
language sql as $$ select id from fixture where label = name $$;

-- What the student's list holds, as one text per row, in question order.
create function pg_temp.rows_of(student uuid) returns text
language sql as $$
  select coalesce(string_agg(
           right(e.item_id::text, 2) || ':' || coalesce(e.gap_days::text, 'retired'),
           ' ' order by e.item_id), '')
    from public.review_entries e where e.student_id = student;
$$;

-- Three sessions, started by T: "class" and "later" for the class, teacher-paced; "quick" for no
-- class.
set local role authenticated;
select pg_temp.act_as('00000000-0000-0000-0000-0000006290a1');
insert into fixture (label, id) select 'class', public.start_session(
  source_bank => '00000000-0000-0000-0000-0000006290b1'::uuid,
  target_class => '00000000-0000-0000-0000-0000006290c1'::uuid);
insert into fixture (label, id) select 'later', public.start_session(
  source_bank => '00000000-0000-0000-0000-0000006290b1'::uuid,
  target_class => '00000000-0000-0000-0000-0000006290c1'::uuid);
insert into fixture (label, id) select 'quick', public.start_session(
  source_bank => '00000000-0000-0000-0000-0000006290b1'::uuid);
reset role;

-- Each session plays e1, e2, e3, e4 in that order, whatever order the quiz gave.
set local session_replication_role = replica;
update public.sessions
   set item_set = '["00000000-0000-0000-0000-0000006290e1", "00000000-0000-0000-0000-0000006290e2",
                    "00000000-0000-0000-0000-0000006290e3", "00000000-0000-0000-0000-0000006290e4"]'
 where id in (pg_temp.fx('class'), pg_temp.fx('later'), pg_temp.fx('quick'));
set local session_replication_role = origin;

-- Joining, as the join action calls it: M linked in "class" and "later"; G anonymously in "class"
-- (a guest), and M anonymously in "quick", which has no class to link to.
insert into fixture (label, id)
  select 'm_class', (select participant_id from public.join_session(pg_temp.fx('class'), 'Mia Chen',
    '00000000-0000-0000-0000-0000006290d1'));
insert into fixture (label, id)
  select 'm_later', (select participant_id from public.join_session(pg_temp.fx('later'), 'Mia Chen',
    '00000000-0000-0000-0000-0000006290d1'));
insert into fixture (label, id)
  select 'g_class', (select participant_id from public.join_session(pg_temp.fx('class'), 'Grace'));
insert into fixture (label, id)
  select 'm_quick', (select participant_id from public.join_session(pg_temp.fx('quick'), 'Mia Chen',
    '00000000-0000-0000-0000-0000006290d1'));

select ok(
  (select profile_id from public.participants where id = pg_temp.fx('m_class'))
    = '00000000-0000-0000-0000-0000006290d1'
  and (select profile_id from public.participants where id = pg_temp.fx('g_class')) is null
  and (select profile_id from public.participants where id = pg_temp.fx('m_quick')) is null,
  'fixtures: M is linked in the class session; the guest, and M in the quick one, are not'
);

-- The rooms move. "class" reaches question 3 of 4; "later" question 1; "quick" all four.
update public.sessions set status = 'running', current_position = 1
 where id in (pg_temp.fx('class'), pg_temp.fx('later'), pg_temp.fx('quick'));
update public.sessions set current_position = 3 where id = pg_temp.fx('class');
update public.sessions set current_position = 4 where id = pg_temp.fx('quick');

-- Answers, written as record_session_response writes them.
insert into public.session_responses
  (session_id, org_id, participant_id, item_id, item_position, response, points, max_points, model)
select pg_temp.fx(v.session), '00000000-0000-0000-0000-0000006290a0', pg_temp.fx(v.participant),
       v.item::uuid, v.pos, '{}', v.points, v.max_points, 'zero_one'
  from (values
    -- M in class: wrong on e1, e2 left blank, wrong on e3; e4 never reached.
    ('class', 'm_class', '00000000-0000-0000-0000-0000006290e1', 1, 0, 1),
    ('class', 'm_class', '00000000-0000-0000-0000-0000006290e3', 3, 0, 1),
    -- G, as a guest in the class session: wrong on e1 and e2.
    ('class', 'g_class', '00000000-0000-0000-0000-0000006290e1', 1, 0, 1),
    ('class', 'g_class', '00000000-0000-0000-0000-0000006290e2', 2, 0, 3),
    -- M in the later session: wrong on e1.
    ('later', 'm_later', '00000000-0000-0000-0000-0000006290e1', 1, 0, 1),
    -- M, anonymous in the quick session: wrong on e4.
    ('quick', 'm_quick', '00000000-0000-0000-0000-0000006290e4', 4, 0, 1)
  ) as v(session, participant, item, pos, points, max_points);

-- The quick session ends; the class session is still running.
update public.sessions set status = 'ended' where id = pg_temp.fx('quick');

-- ---------------------------------------------------------------------------
-- The function keeps its name, signature, grants and lock
-- ---------------------------------------------------------------------------

select ok(
  has_function_privilege('service_role', 'public.fill_review_from_assignments(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.fill_review_from_assignments(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.fill_review_from_assignments(uuid)', 'execute'),
  'the fill is still the service role''s alone'
);
select ok(
  (select p.prosecdef and p.proconfig @> array['search_path=""']
          and p.prorettype = 'integer'::regtype
     from pg_proc p where p.oid = 'public.fill_review_from_assignments(uuid)'::regprocedure),
  'a security definer with an empty search_path, still returning a count'
);
select ok(
  (select p.prosrc like '%private.lock_review_list(student)%'
          and p.prosrc like '%private.my_live_places(student)%'
          and p.prosrc like '%private.apply_review_answer(%'
     from pg_proc p where p.oid = 'public.fill_review_from_assignments(uuid)'::regprocedure),
  'it takes the per-student lock, reads live sessions through my_live_places, and writes through apply_review_answer'
);

-- ---------------------------------------------------------------------------
-- A running session adds nothing; nor does a guest's answer
-- ---------------------------------------------------------------------------

set local role service_role;
select is(
  public.fill_review_from_assignments('00000000-0000-0000-0000-0000006290d1'),
  0,
  'while the class session runs, and with only an anonymous quick session ended, nothing is added'
);
reset role;
select is(pg_temp.rows_of('00000000-0000-0000-0000-0000006290d1'), '', 'M''s list is empty');

-- e3 is taken back to a draft before the session ends.
set local session_replication_role = replica;
update public.items set status = 'draft' where id = '00000000-0000-0000-0000-0000006290e3';
set local session_replication_role = origin;

update public.sessions set status = 'ended' where id = pg_temp.fx('class');

-- ---------------------------------------------------------------------------
-- Once it ends: the missed questions it reached, once
-- ---------------------------------------------------------------------------

set local role service_role;
select is(
  public.fill_review_from_assignments('00000000-0000-0000-0000-0000006290d1'),
  2,
  'after the end, the missed questions the session reached and still published are added'
);
select is(
  public.fill_review_from_assignments('00000000-0000-0000-0000-0000006290d1'),
  0,
  'and loading the home again adds none again'
);
select is(
  public.fill_review_from_assignments('00000000-0000-0000-0000-0000006290d2'),
  0,
  'a member who joined as a guest has nothing added from what they answered'
);
reset role;

select is(
  pg_temp.rows_of('00000000-0000-0000-0000-0000006290d1'),
  'e1:1 e2:1',
  'M: e1 (wrong) and e2 (left blank) wait out the 1 day gap; not e3 (a draft), not e4 (never reached, and only answered as a guest)'
);
select is(pg_temp.rows_of('00000000-0000-0000-0000-0000006290d2'), '', 'G''s list stays empty');
select is(
  (select count(*)::integer
     from public.review_entries e
     join public.sessions s on s.id = pg_temp.fx('class')
    where e.student_id = '00000000-0000-0000-0000-0000006290d1'
      and e.last_answered_at = s.closed_at
      and e.due_at = s.closed_at + interval '24 hours'
      and e.org_id = '00000000-0000-0000-0000-0000006290a0'
      and e.retired_at is null),
  2,
  'each miss counts from the session''s end: due 24 hours after it, which is its last answer'
);
select ok(
  (select bool_and(e.entered_at is not null) from public.review_entries e
    where e.student_id = '00000000-0000-0000-0000-0000006290d1'),
  'each row records when it entered'
);

-- A blank is a miss even when the session ended on the question.
select is(
  (select pl.response_id is null and pl.worth = 3
     from private.my_live_places('00000000-0000-0000-0000-0000006290d1', pg_temp.fx('class')) pl
    where pl.item_id = '00000000-0000-0000-0000-0000006290e2'),
  true,
  'the blank e2 was reached, at its own worth of 3'
);

-- Published again: its miss is picked up on the next load.
set local session_replication_role = replica;
update public.items set status = 'published' where id = '00000000-0000-0000-0000-0000006290e3';
set local session_replication_role = origin;
set local role service_role;
select is(
  public.fill_review_from_assignments('00000000-0000-0000-0000-0000006290d1'),
  1,
  'a missed question published again is added on the next load'
);
reset role;
select is(
  pg_temp.rows_of('00000000-0000-0000-0000-0000006290d1'),
  'e1:1 e2:1 e3:1',
  'e3 joins the list'
);

-- ---------------------------------------------------------------------------
-- A later miss resets a row; an earlier one does not undo a later answer
-- ---------------------------------------------------------------------------

-- e1 had retired after a review that came before the class ended; e2 was answered in review
-- an hour after the class ended and moved to the 3 day gap.
update public.review_entries e
   set gap_days = null, due_at = null, retired_at = s.closed_at - interval '2 hours',
       last_answered_at = s.closed_at - interval '2 hours'
  from public.sessions s
 where s.id = pg_temp.fx('class')
   and e.student_id = '00000000-0000-0000-0000-0000006290d1'
   and e.item_id = '00000000-0000-0000-0000-0000006290e1';
update public.review_entries e
   set gap_days = 3, due_at = s.closed_at + interval '73 hours',
       last_answered_at = s.closed_at + interval '1 hour'
  from public.sessions s
 where s.id = pg_temp.fx('class')
   and e.student_id = '00000000-0000-0000-0000-0000006290d1'
   and e.item_id = '00000000-0000-0000-0000-0000006290e2';

set local role service_role;
select is(
  public.fill_review_from_assignments('00000000-0000-0000-0000-0000006290d1'),
  1,
  'only the row answered before the session ended is moved'
);
reset role;
select is(
  pg_temp.rows_of('00000000-0000-0000-0000-0000006290d1'),
  'e1:1 e2:3 e3:1',
  'the retired e1 goes back to 1 day; e2, answered in review after the class, keeps its 3 day gap'
);

-- The later session ends two hours after the first and M missed e1 in it too.
update public.sessions set status = 'ended' where id = pg_temp.fx('later');
set local session_replication_role = replica;
update public.sessions s
   set closed_at = c.closed_at + interval '2 hours'
  from public.sessions c
 where s.id = pg_temp.fx('later') and c.id = pg_temp.fx('class');
set local session_replication_role = origin;

set local role service_role;
select is(
  public.fill_review_from_assignments('00000000-0000-0000-0000-0000006290d1'),
  1,
  'a miss in a later session is applied once'
);
select is(
  public.fill_review_from_assignments('00000000-0000-0000-0000-0000006290d1'),
  0,
  'and once only'
);
reset role;
select is(
  (select e.last_answered_at = s.closed_at and e.due_at = s.closed_at + interval '24 hours'
     from public.review_entries e
     join public.sessions s on s.id = pg_temp.fx('later')
    where e.student_id = '00000000-0000-0000-0000-0000006290d1'
      and e.item_id = '00000000-0000-0000-0000-0000006290e1'),
  true,
  'e1 now counts from the later session''s end'
);
select is(
  pg_temp.rows_of('00000000-0000-0000-0000-0000006290d1'),
  'e1:1 e2:3 e3:1',
  'and nothing else moved'
);

-- ---------------------------------------------------------------------------
-- No other reader changed
-- ---------------------------------------------------------------------------

select is(
  (select count(*)::integer from private.my_live_places('00000000-0000-0000-0000-0000006290d1')),
  4,
  'my_live_places is unchanged: three reached in "class", one in "later", nothing from "quick"'
);
select is(
  (select count(*)::integer from public.review_entries
    where student_id = '00000000-0000-0000-0000-0000006290d1'
      and item_id = '00000000-0000-0000-0000-0000006290e4'),
  0,
  'e4, never reached in the class session, is not on the list'
);

select * from finish();
rollback;
