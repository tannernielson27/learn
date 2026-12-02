-- Questions missed in a class live session join the review list (#629; ADR 0015 decision 6 as
-- amended, ADR 0019).
--
-- ---------------------------------------------------------------------------
-- What changes
-- ---------------------------------------------------------------------------
--
-- public.fill_review_from_assignments(student), the pick-up the student home runs in after()
-- (src/lib/practice/review.ts), is replaced in place, with the same name, signature, return type and
-- grants, so the app's call does not change. It still applies the misses of the student's released
-- assignments exactly as 20261126000400 did, and now also the misses of the student's ended class
-- live sessions, by the rules ADR 0015 already set for a student's own live results, read through
-- the one place they are kept, private.my_live_places(student):
--
--   * only a participant row linked to the student's account (participants.profile_id), so a
--     session joined as a guest, and every quick session (it links nobody), adds nothing;
--   * only a session whose status is 'ended': the end is the reveal, when the student's results
--     page (/learn/live/[sessionId]) shows every key;
--   * only the questions the session reached (for a teacher-paced session positions 1 to where it
--     ended, plus any the student answered; for a student-paced one the whole set), so a question
--     the teacher kept for next time is never put on the list;
--   * the 50 most recently ended such sessions, as my_live_places reads them.
--
-- A question left blank counts as missed at its own worth (my_live_places' worth: the item's
-- scoring.maxPoints). A question whose worth reads 0 (no maxPoints) is still a miss, given a worth
-- of 1, as the assignment fill counts a blank it has no maximum for: the worth never changes where
-- a miss sends a row (private.review_next compares it only with 0 points). An answer is a miss when
-- it is marked, worth something, and below full marks, as for an assignment. Only a question still
-- published and of the session's own workspace, since a review run plays a frozen copy of the
-- published question.
--
-- ---------------------------------------------------------------------------
-- The time of a live miss: the session's end
-- ---------------------------------------------------------------------------
--
-- Each live miss is applied at sessions.closed_at, not at the response's own time. A blank has no
-- response and so no time of its own; the end is the moment the database lets the student read
-- every key of the session (ADR 0015), which is when ADR 0019 says a miss enters ("once they have
-- been shown its key"); and it is one time per session set by the database's own trigger, as an
-- attempt's submit is one time per attempt for the assignment fill. The row's due time counts 24
-- hours from it. A miss is applied only when its time is later than the row's last_answered_at,
-- which it then becomes, so a second load changes nothing, and a review answered after the session
-- ended is never undone by it.
--
-- ---------------------------------------------------------------------------
-- Unchanged from 20261126000400
-- ---------------------------------------------------------------------------
--
-- The per-student lock (private.lock_review_list) taken first; every write through
-- private.apply_review_answer, so by private.review_next; of a question's misses, across both
-- sources, only the latest is applied (a miss sets a row from its own time alone, so replaying the
-- earlier ones first ends in the same row); the misses applied in time order, then by question;
-- at most 1000 a call, the next load taking the rest; the count of rows added or moved returned.
--
-- The live phone path imports none of this (src/components/live/noClientStudentLiveResults.test.ts);
-- no table, column, policy, grant or other function changes. Safe to replay on a fresh project: one
-- function replaced in place and its grants restated. Depends on 20261126000400_review_entries and
-- 20261025010000_student_live_results.

create or replace function public.fill_review_from_assignments(student uuid)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  applied integer := 0;
  miss record;
begin
  if student is null then
    return 0;
  end if;
  -- Two loads of the home at once, or a load and an answer, write one after the other, and the
  -- last answers read below are still the last when each miss is applied.
  perform private.lock_review_list(student);

  for miss in
    with best as (
      select distinct on (a.assignment_id) a.id, a.assignment_id, a.submitted_at
        from public.assignment_attempts a
       where a.student_id = student
         and a.submitted_at is not null
         and a.score is not null
         and a.max_score is not null
       order by a.assignment_id, a.score desc, a.number
    ),
    released as (
      select b.*
        from best b
       where private.assignment_results_released(student, b.assignment_id)
    ),
    placed as (
      select r.id as attempt_id, r.submitted_at, s.org_id,
             case when (place.v #>> '{}')
                         ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                  then (place.v #>> '{}')::uuid end as item_id
        from released r
        join public.assignments s on s.id = r.assignment_id
        cross join lateral jsonb_array_elements(
          case when jsonb_typeof(s.item_set) = 'array' then s.item_set else '[]'::jsonb end
        ) as place(v)
       where jsonb_typeof(place.v) = 'string'
    ),
    assignment_misses as (
      -- A blank question is a miss worth the question: nothing of one.
      select p.item_id, i.org_id, p.submitted_at as missed_at,
             coalesce(r.points, 0) as earned, coalesce(r.max_points, 1) as possible
        from placed p
        join public.items i on i.id = p.item_id and i.org_id = p.org_id
        left join public.attempt_responses r
          on r.attempt_id = p.attempt_id and r.item_id = p.item_id
       where i.status = 'published'
         and (
           r.item_id is null
           or (r.points is not null and r.max_points > 0 and r.points < r.max_points)
         )
    ),
    live_misses as (
      -- ADR 0015's places: linked participant rows only, ended sessions only, reached questions
      -- only. A blank is a miss at the question's own worth; the time is the session's end.
      select pl.item_id, i.org_id, s.closed_at as missed_at,
             coalesce(r.points, 0) as earned,
             case when r.id is not null then r.max_points
                  when pl.worth > 0 then pl.worth
                  else 1 end as possible
        from private.my_live_places(student) pl
        join public.sessions s on s.id = pl.session_id
        join public.items i on i.id = pl.item_id and i.org_id = s.org_id
        left join public.session_responses r on r.id = pl.response_id
       where s.status = 'ended'
         and s.closed_at is not null
         and i.status = 'published'
         and (
           r.id is null
           or (r.points is not null and r.max_points > 0 and r.points < r.max_points)
         )
    ),
    missed as (
      -- Of a question's misses, from either source, the latest.
      select distinct on (m.item_id) m.item_id, m.org_id, m.missed_at, m.earned, m.possible
        from (
          select * from assignment_misses
          union all
          select * from live_misses
        ) m
       order by m.item_id, m.missed_at desc
    )
    select m.item_id, m.org_id, m.missed_at, m.earned, m.possible
      from missed m
      left join public.review_entries e
        on e.student_id = student and e.item_id = m.item_id
     where e.item_id is null or m.missed_at > e.last_answered_at
     order by m.missed_at, m.item_id
     limit 1000
  loop
    perform private.apply_review_answer(student, miss.item_id, miss.org_id, miss.earned,
                                        miss.possible, miss.missed_at, false);
    applied := applied + 1;
  end loop;
  return applied;
end;
$$;

comment on function public.fill_review_from_assignments(uuid) is
  'The student home''s pick-up (#627, #629): applies the misses of released assignments and of '
  'ended class live sessions to the student''s review list. Service role only.';

revoke all on function public.fill_review_from_assignments(uuid) from public, anon, authenticated;
grant execute on function public.fill_review_from_assignments(uuid) to service_role;
