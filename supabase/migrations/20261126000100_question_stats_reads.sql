-- How a question has performed across every live session and assignment it was used in (#616).
--
-- Scored answers sit in two places with two access rules. public.session_responses is readable by
-- an author of the workspace; public.attempt_responses gives authors no column grant on scores,
-- which they reach only through assignment_report_rows. Both store the source question's id
-- (item_id), so answers can be grouped back to one question. This adds the two reads that do it,
-- for #615's statistics (src/lib/ngn/questionStats.ts) through src/lib/supabase/questionStatsReads.ts.
--
-- What this migration adds:
--
--   1. public.quiz_question_marks(target_bank, after_use_kind, after_use_id, after_answerer,
--      after_item_id, page_size): for every question now in the quiz, one row per counted scored
--      answer: the use it came from (use_kind, use_id, used_at), an opaque answerer key, points,
--      max_points, and the key it was scored with (scored_key). No answer content. One page at a
--      time, after a cursor; see "Reading it a page at a time" below.
--   2. public.question_answers(target_item): for one question, the same rows with the response
--      and the whole stored reveal in place of scored_key, newest first, at most 2,000.
--   3. attempt_responses_item_id_idx, so "every attempt answer to these questions" is an index
--      read. session_responses_item_id_idx already exists (20260920130000).
--
-- ---------------------------------------------------------------------------
-- Who may read it
-- ---------------------------------------------------------------------------
--
-- An author (instructor or admin) of the quiz's own workspace, with the same two checks
-- assignment_report_rows and private.progress_class make: private.is_author() and the quiz's (or
-- question's) org_id = private.current_org_id(). Anyone else (a student, a teacher of another
-- workspace, an account with no role) gets no rows, never an error, so a quiz they cannot see
-- reads exactly like one nobody has answered. Security definer because attempt_responses' scores
-- and reveals are out of an author's column grant, as they are for assignment_report_rows.
-- Granted to authenticated only; anon and the service role hold nothing.
--
-- ---------------------------------------------------------------------------
-- Which answers count
-- ---------------------------------------------------------------------------
--
-- * A live session's answers only once it has ended (sessions.status = 'ended'), every
--   participant's, guests included. One row per participant per position
--   (session_responses_once), and so per question.
-- * An assignment's answers only once it has closed (private.assignment_refusal = 'closed', the
--   rule of the report and the student's results), and only the student's first submitted
--   attempt: the submitted attempt with the lowest `number` (assignment_attempts_number_key makes
--   it unique per student and assignment, so there is no tie; submitted_at plays no part, so two
--   attempts submitted at the same instant still give attempt 1). An unsubmitted attempt and a
--   response with no mark add nothing. Grades are untouched: reports and class progress keep the
--   best-attempt rule.
-- * Practice never counts: its answers are in practice_responses, which neither function reads.
-- * A question counts by item_id, so a question moved to another quiz keeps its answers, from
--   every use, whichever quiz the use was made from. A case study step is a question like any
--   other. A question deleted since is not in the quiz and has no rows.
--
-- ---------------------------------------------------------------------------
-- What each row says
-- ---------------------------------------------------------------------------
--
-- use_kind is 'live' or 'assignment'; use_id the session or the assignment; used_at a session's
-- start (opened_at) or an assignment's close (closes_at), as in class_progress.
--
-- answerer is md5(use_id || ':' || participant id) for a live answer and md5(use_id || ':' ||
-- student id) for an assignment answer: stable within a use, the same in both functions, and
-- different for the same person in two uses, so it is not a key to join answers across uses. It
-- is not a secret and does not hide who answered: the assignment report hands an author every
-- student id of the assignment, and md5(assignment id || ':' || student id) recomputes each key.
--
-- So question_answers ties a named student to what they answered. It returns an assignment
-- answer's `response`, which an author could not read before: attempt_responses grants
-- authenticated no select, and the assignment report carries scores, not responses. With the key
-- recomputed from the report, an author can read which option each named student of their own
-- workspace chose. That is deliberate (a teacher reviewing a question may look at how their own
-- students answered it, as they already can for a live session through session_responses), it
-- stays inside the author's own workspace, and it is recorded in docs/audits/S10-security.md.
--
-- scored_key is the stored reveal's answerKey and scoring, {answerKey, scoring}, with the
-- rationale left out, or null for a row written before 20260928000000_scored_reveal.sql. #615 sets
-- aside an answer scored with an earlier key (earlierAnswers); whether a key is the current one is
-- decided in TS against the question as it is now (scoredWithCurrentKey), never here, so the
-- comparison rules stay in one place.
--
-- quiz_question_marks returns every counted answer to every question in the quiz, so each
-- answerer's share on the rest of the use is there for #615's separation figure.
--
-- ---------------------------------------------------------------------------
-- Reading it a page at a time
-- ---------------------------------------------------------------------------
--
-- At the scale it is built for (50 questions, 20,000 answers each) the quiz read is about a
-- million rows, far past one PostgREST response. rpc(...).range() would re-run the whole function
-- for every page and cut it outside, so it pages itself by cursor (keyset) instead. Rows come in
-- (use_kind, use_id, answerer, item_id) order, then position. A page holds up to page_size rows
-- (clamped to 1..1000, default 1000); the next page is asked for with the last row's use_kind,
-- use_id, answerer and item_id, and the read is done at the first page shorter than page_size.
-- With no cursor (after_use_kind null) the read starts at the beginning.
--
-- The body is plpgsql so it can stop once the page is full. It walks the workspace's counted uses
-- in (use_kind, use_id) order from the cursor's use on, and for each runs one query for that
-- use's rows, read by the use's own index (session_responses_session_position_idx, or
-- assignment_attempts_number_key and attempt_responses' primary key), filtered to the quiz's
-- questions and, within the cursor's use only, to rows after the cursor. A plain SQL body did not
-- stop early: the planner built every use's rows and then sorted for the top of the page (17 s
-- for one page on a million stub rows). This one measured 9 to 36 ms a page on the same scale.
-- A page ends between two (answerer, question) pairs, never inside one, so a question a session
-- asked twice is never split across the cursor; such a page may hold a row or two over page_size.
--
-- ---------------------------------------------------------------------------
-- Known limits
-- ---------------------------------------------------------------------------
--
-- * scored_key is null for an answer stored before 20260928000000_scored_reveal.sql. #615's
--   scoredWithCurrentKey treats a null key as the current one, because there is nothing to
--   compare. So an answer from before stored reveals still counts after the question's key has
--   changed, though it may have been scored with the old key. Kept: those answers are old, few,
--   and there is no record of which key scored them.
-- * A session asks one question twice only when a step sits in two case studies of the same
--   quiz. A page that would end inside such a pair runs a row over page_size, and PostgREST's
--   max_rows (1000, supabase/config.toml) would cut that row from a page of 1,000, so the second
--   answer would be missed. Rare enough to leave; the cursor would need item_position to close it.
--
-- Nothing here writes. Safe to replay on a fresh project: an index made only if it is missing,
-- the one-argument quiz_question_marks dropped if it is there, and two new functions with their
-- grants.

-- ---------------------------------------------------------------------------
-- 3. The index
-- ---------------------------------------------------------------------------

create index if not exists attempt_responses_item_id_idx
  on public.attempt_responses (item_id);

-- ---------------------------------------------------------------------------
-- 1. Every counted mark for every question in a quiz
-- ---------------------------------------------------------------------------

-- Written first with one argument and read with range(); a database that applied that version
-- must not keep it beside the paged one.
drop function if exists public.quiz_question_marks(uuid);

create function public.quiz_question_marks(
  target_bank uuid,
  after_use_kind text default null,
  after_use_id uuid default null,
  after_answerer text default null,
  after_item_id uuid default null,
  page_size integer default 1000
)
returns table (
  use_kind text,
  use_id uuid,
  used_at timestamptz,
  answerer text,
  item_id uuid,
  points numeric,
  max_points numeric,
  scored_key jsonb
)
language plpgsql stable security definer set search_path = ''
as $$
declare
  quiz_org uuid;
  questions uuid[];
  wanted integer := least(greatest(coalesce(page_size, 1000), 1), 1000);
  sent integer := 0;
  last_answerer text;
  last_item uuid;
  in_cursor boolean;
  u record;
  m record;
begin
  select b.org_id into quiz_org
    from public.item_banks b
   where b.id = target_bank
     and (select private.is_author())
     and b.org_id = (select private.current_org_id());
  if quiz_org is null then
    return;
  end if;

  select array_agg(i.id) into questions
    from public.items i
   where i.bank_id = target_bank and i.org_id = quiz_org;
  if questions is null then
    return;
  end if;

  -- The workspace's counted uses in (use_kind, use_id) order, from the cursor's use on. A use
  -- none of the quiz's questions were answered in yields no rows below and is passed over.
  for u in
    select k.kind, k.id, k.at
      from (
        select 'assignment'::text as kind, a.id, a.closes_at as at
          from public.assignments a
         where a.org_id = quiz_org
           and private.assignment_refusal(a.opens_at, a.closes_at) is not distinct from 'closed'
        union all
        select 'live'::text, s.id, s.opened_at
          from public.sessions s
         where s.org_id = quiz_org and s.status = 'ended'
      ) k
     where after_use_kind is null or (k.kind, k.id) >= (after_use_kind, after_use_id)
     order by k.kind, k.id
  loop
    in_cursor := coalesce(u.kind = after_use_kind and u.id = after_use_id, false);

    for m in
      select w.answerer, w.item_id, w.points, w.max_points, w.reveal
        from (
          -- The session's own rows, by session_responses_session_position_idx, then the quiz's
          -- questions among them. OFFSET 0 keeps the question filter out of the scan: with it
          -- inside, the generic plan ANDs in session_responses_item_id_idx and reads every answer
          -- to every question of the quiz, on every page.
          select md5(u.id::text || ':' || r.participant_id::text) as answerer,
                 r.item_id, r.points, r.max_points, r.reveal, r.item_position
            from (
              select sr.participant_id, sr.item_id, sr.points, sr.max_points, sr.reveal,
                     sr.item_position
                from public.session_responses sr
               where u.kind = 'live' and sr.session_id = u.id and sr.org_id = quiz_org
              offset 0
            ) r
           where r.item_id = any (questions)
          union all
          select md5(u.id::text || ':' || x.student_id::text),
                 r.item_id, r.points, r.max_points, r.reveal, null::smallint
            from public.assignment_attempts x
            join public.attempt_responses r on r.attempt_id = x.id and r.org_id = x.org_id
           where u.kind = 'assignment'
             and x.assignment_id = u.id and x.org_id = quiz_org
             and x.submitted_at is not null
             and r.item_id = any (questions)
             and r.points is not null and r.max_points is not null
             and not exists (
               select 1 from public.assignment_attempts y
                where y.assignment_id = x.assignment_id and y.student_id = x.student_id
                  and y.submitted_at is not null and y.number < x.number
             )
        ) w
       where not in_cursor or (w.answerer, w.item_id) > (after_answerer, after_item_id)
       order by w.answerer, w.item_id, w.item_position nulls first
    loop
      -- A full page stops between two (answerer, question) pairs, never inside one, so a
      -- question asked twice in a session is never split across the cursor.
      if sent >= wanted and not (m.answerer = last_answerer and m.item_id = last_item) then
        return;
      end if;
      use_kind := u.kind;
      use_id := u.id;
      used_at := u.at;
      answerer := m.answerer;
      item_id := m.item_id;
      points := m.points;
      max_points := m.max_points;
      scored_key := case when m.reveal is not null
                         then jsonb_build_object('answerKey', m.reveal -> 'answerKey',
                                                 'scoring', m.reveal -> 'scoring') end;
      return next;
      sent := sent + 1;
      last_answerer := m.answerer;
      last_item := m.item_id;
    end loop;
  end loop;
end;
$$;

revoke all on function public.quiz_question_marks(uuid, text, uuid, text, uuid, integer)
  from public, anon, service_role;
grant execute on function public.quiz_question_marks(uuid, text, uuid, text, uuid, integer)
  to authenticated;

-- ---------------------------------------------------------------------------
-- 2. One question's counted answers, with what was answered
-- ---------------------------------------------------------------------------

create function public.question_answers(target_item uuid)
returns table (
  use_kind text,
  use_id uuid,
  used_at timestamptz,
  answerer text,
  item_id uuid,
  points numeric,
  max_points numeric,
  response jsonb,
  reveal jsonb
)
language sql stable security definer set search_path = ''
as $$
  with question as (
    select i.id, i.org_id
      from public.items i
     where i.id = target_item
       and (select private.is_author())
       and i.org_id = (select private.current_org_id())
  ),
  live_answers as (
    select 'live'::text as use_kind, s.id as use_id, s.opened_at as used_at,
           md5(s.id::text || ':' || r.participant_id::text) as answerer,
           r.item_id, r.points, r.max_points, r.response, r.reveal, r.item_position
      from question q
      join public.session_responses r on r.item_id = q.id and r.org_id = q.org_id
      join public.sessions s on s.id = r.session_id and s.org_id = r.org_id
     where s.status = 'ended'
  ),
  assignment_answers as (
    select 'assignment'::text, a.id, a.closes_at,
           md5(a.id::text || ':' || x.student_id::text),
           r.item_id, r.points, r.max_points, r.response, r.reveal, null::smallint
      from question q
      join public.attempt_responses r on r.item_id = q.id and r.org_id = q.org_id
      join public.assignment_attempts x on x.id = r.attempt_id and x.org_id = r.org_id
      join public.assignments a on a.id = x.assignment_id and a.org_id = x.org_id
     where r.points is not null and r.max_points is not null
       and x.submitted_at is not null
       and private.assignment_refusal(a.opens_at, a.closes_at) is not distinct from 'closed'
       and not exists (
         select 1 from public.assignment_attempts y
          where y.assignment_id = x.assignment_id and y.student_id = x.student_id
            and y.submitted_at is not null and y.number < x.number
       )
  ),
  answers as (
    select * from live_answers
    union all
    select * from assignment_answers
  )
  select a.use_kind, a.use_id, a.used_at, a.answerer, a.item_id, a.points, a.max_points,
         a.response, a.reveal
    from answers a
   order by a.used_at desc, a.use_kind, a.use_id, a.answerer, a.item_position nulls first
   limit 2000;
$$;

revoke all on function public.question_answers(uuid) from public, anon, service_role;
grant execute on function public.question_answers(uuid) to authenticated;
