-- ---------------------------------------------------------------------------
-- A live answer in two round trips instead of four
-- ---------------------------------------------------------------------------
--
-- `POST /api/live/submit` made four calls in a row for every answer:
--
--   1. `resume_participant`        — who is asking (and an UPDATE of `participants.last_seen_at`)
--   2. `begin_session_submission`  — charge the submit limit, and is the room taking answers
--   3. a select of `public.items`  — the item the room is on, with its key, to score against
--   4. `record_session_response`   — the write, with the room checked again in the same statement
--
-- `public.begin_live_submission` is the first three in one call. The route scores what it returns
-- with the same TypeScript as before and then makes call 4 exactly as before, so a submit is two
-- round trips. Nothing about who may answer, what is charged, what is refused or how it is scored
-- changes:
--
--   * **The token** is matched exactly as `resume_participant` matches it
--     (20260921000000_resume_participant_joined_at.sql): the same three conditions, the same
--     digest of the same coalesced secret, and the same answer for every kind of mismatch — no
--     rows at all, which the route turns into the same 401 `not_joined`. Like `resume_participant`
--     it also needs the session row to exist (the join on `public.sessions`). It is checked before
--     anything is charged, so nobody spends a budget that is not theirs.
--   * **The limit and the room** are `begin_session_submission` itself, called rather than copied,
--     so its refusals and their order (`canSubmit` in src/lib/live/state.ts) cannot drift from the
--     function older deployments still call. Same rate limit, charged once per submit, as before.
--   * **The item** is the nine columns the route selected (`ITEM_COLUMNS` in submitRoute.ts), read
--     by the id `begin_session_submission` answered with, or null when that row is gone, which the
--     route answers with the same 409 as before. It carries its key; this function is granted to
--     `service_role` alone, and the key stays in the route exactly as it did when the route read
--     the table itself. Nothing returned here is sent to a phone.
--
-- **`last_seen_at` is not written.** As `20261013120000_open_session_view.sql` found, nothing in
-- `src` or `supabase` reads it (searched again for this change); `resume_participant` keeps
-- writing it for the callers that still use it.
--
-- Every function this replaces on the route is kept: the app deploys before the migration is
-- pushed, so the route falls back to them on PGRST202, and other callers still use them.
--
-- Security definer, `search_path = ''` and service-role-only execute, as `resume_participant`,
-- `begin_session_submission` and `open_session_view` are.

create function public.begin_live_submission(
  target_participant uuid,
  target_session uuid,
  presented_secret text,
  requested_position smallint default null
)
returns table (
  refusal text,
  item_position smallint,
  item_id uuid,
  submit_item jsonb
)
language plpgsql security definer set search_path = ''
as $$
declare
  opening record;
  found_item jsonb;
begin
  -- `resume_participant`'s match, word for word, without its UPDATE. A missing or malformed
  -- secret hashes to something no row holds, so it takes the same path as a wrong one: no rows,
  -- and a caller that cannot tell the two apart.
  if not exists (
    select 1
      from public.participants p
      join public.sessions s on s.id = p.session_id
     where p.id = target_participant
       and p.session_id = target_session
       and p.rejoin_hash = extensions.digest(coalesce(presented_secret, ''), 'sha256')
  ) then
    return;
  end if;

  -- The submit limit and the room, by the function the route called before.
  select o.refusal, o.item_position, o.item_id into opening
    from public.begin_session_submission(target_session, target_participant, requested_position) o;

  if opening.refusal is not null or opening.item_id is null or opening.item_position is null then
    return query select opening.refusal, opening.item_position, opening.item_id, null::jsonb;
    return;
  end if;

  select jsonb_build_object(
           'type', i.type,
           'cjmm_step', i.cjmm_step,
           'tags', i.tags,
           'version', i.version,
           'content', i.content,
           'answer_key', i.answer_key,
           'rationale', i.rationale,
           'scoring', i.scoring)
    into found_item
    from public.items i
   where i.id = opening.item_id;

  return query select null::text, opening.item_position, opening.item_id, found_item;
end;
$$;

comment on function public.begin_live_submission(uuid, uuid, text, smallint) is
  'Everything POST /api/live/submit reads before scoring, in one call: checks the participant '
  'token as resume_participant does (without touching last_seen_at), then answers with '
  'begin_session_submission (the submit limit and the room) and the item row it names. Returns '
  'the item with its key; service_role only, and the route never sends it to a client.';

revoke all on function public.begin_live_submission(uuid, uuid, text, smallint)
  from public, anon, authenticated;
grant execute on function public.begin_live_submission(uuid, uuid, text, smallint) to service_role;
