-- Signed-in devices and sign out elsewhere (#705, S19).
--
-- The account page's "Signed-in devices" block lists the caller's own Supabase Auth sessions and
-- signs one of them out. Two functions, nothing else:
--
--   public.list_my_sessions()           id, created_at, refreshed_at, user_agent of the caller's
--                                       own sessions, newest activity first. No IP address, no
--                                       factor, no tag: the page shows a device and two dates.
--   public.end_my_session(p_session_id) deletes one session of the caller's own, never the
--                                       session the call is made with. Answers 'ended',
--                                       'not_found' (not the caller's, or already gone) or
--                                       'current'. Its refresh tokens go with it, so that device
--                                       cannot refresh; its access token lapses at its expiry.
--
-- "Sign out everywhere else" needs no function: it is Supabase Auth's own logout with
-- scope 'others' (`supabase.auth.signOut({ scope: "others" })`), as the password change uses.
--
-- Who the caller is comes from the verified token only: `auth.uid()` for the account and the
-- `session_id` claim for the current session. Nothing in the call says whose sessions they are.
-- Both are security definer with an empty search_path, executable by `authenticated` alone (not
-- anon, not public, not the service role), and refuse a call with no user (42501).
--
-- auth.sessions.refreshed_at is `timestamp without time zone` in UTC; it is returned as
-- timestamptz, falling back to updated_at and then created_at for a session never refreshed.
--
-- Safe to replay: two `create or replace function`s and their grants; no table, type or row.

-- ---------------------------------------------------------------------------
-- list_my_sessions
-- ---------------------------------------------------------------------------

create or replace function public.list_my_sessions()
returns table (id uuid, created_at timestamptz, refreshed_at timestamptz, user_agent text)
language plpgsql stable security definer set search_path = ''
as $$
declare
  caller uuid := auth.uid();
begin
  if caller is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;

  return query
    select s.id,
           s.created_at,
           coalesce(s.refreshed_at at time zone 'UTC', s.updated_at, s.created_at),
           s.user_agent
      from auth.sessions s
     where s.user_id = caller
       and (s.not_after is null or s.not_after > now())
     order by 3 desc nulls last, s.id
     limit 50;
end;
$$;

revoke all on function public.list_my_sessions() from public, anon, authenticated, service_role;
grant execute on function public.list_my_sessions() to authenticated;

-- ---------------------------------------------------------------------------
-- end_my_session
-- ---------------------------------------------------------------------------

create or replace function public.end_my_session(p_session_id uuid)
returns text
language plpgsql volatile security definer set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  current_claim text := auth.jwt() ->> 'session_id';
  ended uuid;
begin
  if caller is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if p_session_id is null then
    return 'not_found';
  end if;
  -- A token with no readable session claim cannot prove which session is its own, so it ends
  -- none: the caller's own device must never be the one signed out from this page.
  if current_claim is null
     or current_claim !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     or current_claim::uuid = p_session_id then
    return 'current';
  end if;

  -- Supabase Auth's refresh tokens reference the session on delete cascade; deleting them first
  -- keeps that true on a schema where the cascade is missing. user_id there is text.
  delete from auth.refresh_tokens r
   where r.session_id = p_session_id
     and r.user_id = caller::text
     and exists (select 1 from auth.sessions s where s.id = p_session_id and s.user_id = caller);

  delete from auth.sessions s
   where s.id = p_session_id
     and s.user_id = caller
  returning s.id into ended;

  return case when ended is null then 'not_found' else 'ended' end;
end;
$$;

revoke all on function public.end_my_session(uuid) from public, anon, authenticated, service_role;
grant execute on function public.end_my_session(uuid) to authenticated;
