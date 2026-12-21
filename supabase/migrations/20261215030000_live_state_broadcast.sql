-- ---------------------------------------------------------------------------
-- A live session's public state by broadcast, not by `postgres_changes`
-- ---------------------------------------------------------------------------
--
-- Phones and host consoles heard the room move through `postgres_changes` on
-- `live.session_public_state` (20260920130000_live_responses_and_aggregates.sql). That costs the
-- database for as long as anyone is subscribed: Realtime polls its change log and checks each
-- change against every subscriber, the largest single user of database time in the hosted load
-- test (about 10 ms a call, 9,100 calls; docs/load-testing.md, "The wait is not in Postgres").
--
-- From here the row is sent by the database itself, once per write, as a Realtime broadcast on
-- the session's private channel `live:<session id>`, and the clients bind `broadcast` instead.
-- Once no client subscribes to `postgres_changes`, Realtime has no change log to poll for them.
--
-- ## What is sent, and to whom
--
--   * **What:** `to_jsonb(new)`: the public state row as written, the same row a subscriber was
--     sent through `postgres_changes` (`replica identity full`): status, position, item count,
--     reveal, the item's clock, the count of people in the room, `updated_at` and the session id.
--     It holds no key, no rationale, no item id, no org, no host and no join code; the table
--     never had those columns (its comment says so). One field is added: `version`, below.
--   * **To whom:** the private topic `live:<session id>`. Who may read a broadcast there is the
--     `realtime.messages` select policies: a participant whose channel token names this session
--     (20261016010000_room_count.sql) and an author who can read the session row
--     (20260921210000_private_live_channel.sql). Who could be sent the row through
--     `postgres_changes` is the table's own two select policies (20260921210000, with the open one
--     dropped in 20261013000000): the same claim, and the same `exists` on `public.sessions`. Same
--     audience, so nobody hears anything they did not before. The aggregates are never sent here:
--     a phone can read this topic. The host reads them over the Data API instead.
--
-- ## Every writer, without touching any of them
--
-- One `after insert or update` row trigger on the table itself. It covers the mirror trigger on
-- `public.sessions` (latest definition 20260923010000_item_timer.sql), `refresh_participant_count`
-- (20261016010000_room_count.sql) and any later writer, and none of those functions changes. Both
-- write only when something a phone shows has changed, so one write is still one message.
--
-- ## Order
--
-- `version` is a number from one sequence, taken while the write holds the row's lock: a second
-- writer of the same row waits for the first to commit before its own trigger runs, so a later
-- row always carries a larger number. A client drops a message whose number is not above the last
-- one it took. `updated_at` is not used for this: it is `now()`, the start of the writing
-- transaction, and a transaction that started earlier can commit later.
--
-- ## A send that fails
--
-- Never fails or blocks the write: the room moving is what matters, and a phone that missed a
-- message reads the room again on its next rejoin or poll. The failure is caught and raised as a
-- warning. (`realtime.send` also catches its own insert failures; this catches what it cannot:
-- the function missing, not callable, or the sequence failing.)
--
-- ## Rollout
--
-- This is pushed before the clients that listen for it go live, and phones on the old code may
-- still be in a room. So both tables stay in the `supabase_realtime` publication for now and a
-- later change takes them out; until then an old phone still hears `postgres_changes`.

create sequence private.live_state_broadcast_seq as bigint;

comment on sequence private.live_state_broadcast_seq is
  'Orders the broadcasts of live.session_public_state (20261215030000): each carries the next '
  'value as `version`, taken under the row''s lock, so a client can drop one that arrives late.';

revoke all on sequence private.live_state_broadcast_seq from public, anon, authenticated, service_role;

create function private.broadcast_public_state() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  begin
    perform realtime.send(
      to_jsonb(new) || jsonb_build_object('version', nextval('private.live_state_broadcast_seq')),
      'state',
      'live:' || new.session_id::text,
      true
    );
  exception when others then
    raise warning 'broadcast_public_state could not send session % (%: %)',
      new.session_id, sqlstate, sqlerrm;
  end;
  return null;
end;
$$;

comment on function private.broadcast_public_state() is
  'Sends each written live.session_public_state row as a Realtime broadcast, event "state", on the '
  'private topic live:<session id>, with an increasing `version`. A failed send is a warning and '
  'never fails the write (20261215030000).';

revoke all on function private.broadcast_public_state() from public, anon, authenticated, service_role;

create trigger session_public_state_broadcast after insert or update on live.session_public_state
  for each row execute function private.broadcast_public_state();
