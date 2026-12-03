-- The audit log, the owner's per-person actions and the daily digest (#688, ADR 0021 §1, §4, §6):
-- private.audit_events, append-only; record_audit_event, owner_person_history, owner_set_role,
-- owner_remove_from_shared_workspace, owner_clear_suppression, owner_digest_rows and
-- owner_digest_recipients, all reached only by the service role; the rows the existing paths now
-- write (a role change, a removal, a move, an accepted invitation, Add a person); and the digest
-- job's two private functions.
--
-- Replaying the migration is checked outside this file (it is applied twice in a row, then this
-- file runs). Inside it, the triggers are counted, so a replay that stacked a second one would
-- show here.
begin;
create extension if not exists pgtap with schema extensions;
select plan(75);

-- ---------------------------------------------------------------------------
-- Shape and privileges
-- ---------------------------------------------------------------------------

select has_table('private', 'audit_events', 'the audit events table exists');

select ok(
  (select relrowsecurity from pg_class where oid = 'private.audit_events'::regclass),
  'audit_events has row level security on'
);

select ok(
  not exists (
    select 1
      from (values ('anon'), ('authenticated'), ('service_role')) as r(role)
     cross join (values ('select'), ('insert'), ('update'), ('delete'), ('truncate')) as p(priv)
     where has_table_privilege(r.role, 'private.audit_events', p.priv)
  ),
  'no API role can read or write audit_events, the service role included'
);

select ok(
  (select count(*) = 2 from pg_indexes
    where schemaname = 'private' and tablename = 'audit_events'
      and (indexdef like '%(subject_profile_id%' or indexdef like '%(created_at%')),
  'audit_events is indexed on subject_profile_id and on created_at'
);

select ok(
  not exists (
    select 1
      from (values ('public.record_audit_event(uuid, text, text, uuid, uuid, jsonb)'),
                   ('public.owner_person_history(uuid, uuid)'),
                   ('public.owner_set_role(uuid, uuid, text)'),
                   ('public.owner_remove_from_shared_workspace(uuid, uuid)'),
                   ('public.owner_clear_suppression(uuid, text)'),
                   ('public.owner_digest_rows(timestamptz)'),
                   ('public.owner_digest_recipients()')) as f(sig)
     cross join (values ('anon'), ('authenticated')) as r(role)
     where has_function_privilege(r.role, f.sig, 'execute')
  ),
  'anon and authenticated cannot execute any of the new functions'
);

select ok(
  (select bool_and(has_function_privilege('service_role', f.sig, 'execute'))
     from (values ('public.record_audit_event(uuid, text, text, uuid, uuid, jsonb)'),
                  ('public.owner_person_history(uuid, uuid)'),
                  ('public.owner_set_role(uuid, uuid, text)'),
                  ('public.owner_remove_from_shared_workspace(uuid, uuid)'),
                  ('public.owner_clear_suppression(uuid, text)'),
                  ('public.owner_digest_rows(timestamptz)'),
                  ('public.owner_digest_recipients()')) as f(sig)),
  'service_role can execute every new function'
);

select ok(
  (select bool_and(p.prosecdef) from pg_proc p
    where p.oid in ('public.record_audit_event(uuid, text, text, uuid, uuid, jsonb)'::regprocedure,
                    'public.owner_person_history(uuid, uuid)'::regprocedure,
                    'public.owner_set_role(uuid, uuid, text)'::regprocedure,
                    'public.owner_remove_from_shared_workspace(uuid, uuid)'::regprocedure,
                    'public.owner_clear_suppression(uuid, text)'::regprocedure,
                    'public.owner_digest_rows(timestamptz)'::regprocedure,
                    'public.owner_digest_recipients()'::regprocedure,
                    'private.write_audit_event(uuid, text, text, uuid, uuid, jsonb)'::regprocedure)),
  'every new function is security definer'
);

select ok(
  not exists (
    select 1
      from (values ('private.write_audit_event(uuid, text, text, uuid, uuid, jsonb)'),
                   ('private.call_owner_digest_route()'),
                   ('private.schedule_owner_digest()')) as f(sig)
     cross join (values ('anon'), ('authenticated'), ('service_role')) as r(role)
     where has_function_privilege(r.role, f.sig, 'execute')
  ),
  'no API role can call the private audit and digest functions'
);

select is(
  (select count(*)::int from pg_trigger
    where tgrelid = 'private.audit_events'::regclass and not tgisinternal),
  2,
  'audit_events has exactly its two refusing triggers (a replay adds none)'
);

select is(
  (select count(*)::int from pg_trigger
    where not tgisinternal
      and tgname in ('profiles_audit', 'org_invites_audit')),
  2,
  'profiles and org_invites each have one audit trigger'
);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (id, email, aud, role, raw_app_meta_data, raw_user_meta_data,
                        email_confirmed_at, created_at)
values
  -- The owner.
  ('00000000-0000-0000-0000-0000006880a1', 'Owner688@Example.test', 'authenticated',
   'authenticated', '{"provider": "email"}', '{}', now(), now() - interval '30 days'),
  -- A teacher in the shared workspace who is not an owner.
  ('00000000-0000-0000-0000-0000006880a2', 'teacher-688@example.test', 'authenticated',
   'authenticated', '{"provider": "email"}', '{}', now(), now() - interval '30 days'),
  -- The shared workspace's admin.
  ('00000000-0000-0000-0000-0000006880b1', 'admin-688@example.test', 'authenticated',
   'authenticated', '{"provider": "email"}', '{}', now(), now() - interval '30 days'),
  -- A teacher in the shared workspace the owner removes.
  ('00000000-0000-0000-0000-0000006880b2', 'removed-688@example.test', 'authenticated',
   'authenticated', '{"provider": "email"}', '{}', now(), now() - interval '30 days'),
  -- A student.
  ('00000000-0000-0000-0000-0000006880c1', 'student-688@example.test', 'authenticated',
   'authenticated', '{"provider": "email"}', '{}', now(), now() - interval '30 days'),
  -- A teacher with a workspace of their own.
  ('00000000-0000-0000-0000-0000006880d1', 'own-688@example.test', 'authenticated',
   'authenticated', '{"provider": "email"}', '{}', now(), now() - interval '30 days'),
  -- A new sign-up today, whom the owner then adds.
  ('00000000-0000-0000-0000-0000006880e1', 'new-688@example.test', 'authenticated',
   'authenticated', '{"provider": "email"}', '{"display_name": "New Person"}', now(), now()),
  -- A founder and their colleague, for remove_org_member.
  ('00000000-0000-0000-0000-0000006880f1', 'founder-688@example.test', 'authenticated',
   'authenticated', '{"provider": "email"}', '{}', now(), now() - interval '30 days'),
  ('00000000-0000-0000-0000-0000006880f2', 'colleague-688@example.test', 'authenticated',
   'authenticated', '{"provider": "email"}', '{}', now(), now() - interval '30 days');

insert into private.platform_owners (profile_id, note)
values ('00000000-0000-0000-0000-0000006880a1', 'owner');

select private.make_instructor('teacher-688@example.test');
select private.make_instructor('admin-688@example.test');
select private.make_instructor('removed-688@example.test');

-- Made an admin as the SQL editor would: a role change with no signed-in actor.
update public.profiles set role = 'admin' where id = '00000000-0000-0000-0000-0000006880b1';

select is(
  (select row(e.action, e.actor_kind, e.actor_profile_id, e.detail ->> 'from_role',
              e.detail ->> 'to_role')::text
     from private.audit_events e
    where e.subject_profile_id = '00000000-0000-0000-0000-0000006880b1'),
  row('role_changed', 'system', null::uuid, 'instructor', 'admin')::text,
  'a role changed in the SQL editor is recorded, by the system'
);

update public.profiles
   set org_id = (select p.org_id from public.profiles p
                  where p.id = '00000000-0000-0000-0000-0000006880a2'),
       role = 'student'
 where id = '00000000-0000-0000-0000-0000006880c1';

select public.register_instructor('00000000-0000-0000-0000-0000006880d1', 'Own 688 workspace');
select public.register_instructor('00000000-0000-0000-0000-0000006880f1', 'Founder 688 workspace');
update public.profiles
   set org_id = (select p.org_id from public.profiles p
                  where p.id = '00000000-0000-0000-0000-0000006880f1'),
       role = 'instructor'
 where id = '00000000-0000-0000-0000-0000006880f2';

select is(
  (select count(*)::int from private.audit_events),
  1,
  'joining a workspace or signing up (a first role) records nothing'
);

-- The removed teacher is signed in on two devices, and has an invitation waiting.
insert into auth.sessions (id, user_id)
values (gen_random_uuid(), '00000000-0000-0000-0000-0000006880b2'),
       (gen_random_uuid(), '00000000-0000-0000-0000-0000006880b2');
insert into public.org_invites (org_id, email, token_hash, invited_by)
select p.org_id, 'removed-688@example.test', repeat('a', 64),
       '00000000-0000-0000-0000-0000006880a2'
  from public.profiles p where p.id = '00000000-0000-0000-0000-0000006880a2';

-- ---------------------------------------------------------------------------
-- Append-only
-- ---------------------------------------------------------------------------

select throws_ok(
  $$ update private.audit_events set action = 'changed' $$,
  '42501', null, 'an audit row cannot be updated, even by the table owner'
);
select throws_ok(
  $$ delete from private.audit_events $$,
  '42501', null, 'an audit row cannot be deleted'
);
select throws_ok(
  $$ truncate private.audit_events $$,
  '42501', null, 'the audit log cannot be truncated'
);
select throws_ok(
  $$ insert into private.audit_events (actor_kind, action) values ('robot', 'x') $$,
  '23514', null, 'actor_kind is one of owner, teacher, student, system'
);

-- ---------------------------------------------------------------------------
-- As the real API roles
-- ---------------------------------------------------------------------------

set local role authenticated;
select throws_ok(
  $$ select * from private.audit_events $$,
  '42501', null, 'a signed-in user cannot read audit_events'
);
select throws_ok(
  $$ select public.record_audit_event('00000000-0000-0000-0000-0000006880a1', 'owner', 'x') $$,
  '42501', null, 'a signed-in user is refused at record_audit_event'
);
select throws_ok(
  $$ select * from public.owner_person_history('00000000-0000-0000-0000-0000006880a1',
       '00000000-0000-0000-0000-0000006880a2') $$,
  '42501', null, 'a signed-in user is refused at owner_person_history'
);
select throws_ok(
  $$ select public.owner_set_role('00000000-0000-0000-0000-0000006880a1',
       '00000000-0000-0000-0000-0000006880a2', 'admin') $$,
  '42501', null, 'a signed-in user is refused at owner_set_role'
);
reset role;

set local role anon;
select throws_ok(
  $$ select * from public.owner_digest_rows(now() - interval '1 day') $$,
  '42501', null, 'a signed-out visitor is refused at owner_digest_rows'
);
select throws_ok(
  $$ select * from public.owner_digest_recipients() $$,
  '42501', null, 'a signed-out visitor is refused at owner_digest_recipients'
);
reset role;

set local role service_role;

select throws_ok(
  $$ select * from private.audit_events $$,
  '42501', null, 'the service role cannot read audit_events either'
);

-- ---------------------------------------------------------------------------
-- record_audit_event
-- ---------------------------------------------------------------------------

select throws_ok(
  $$ select public.record_audit_event('00000000-0000-0000-0000-0000006880a2', 'owner',
       'owner_send_sign_in_link') $$,
  '42501', null, 'an owner event from an account that is not an owner is refused'
);
select throws_ok(
  $$ select public.record_audit_event(null, 'system', 'Not An Action') $$,
  '22023', null, 'an action that is not lower-case snake is refused'
);
select throws_ok(
  $$ select public.record_audit_event(null, 'system', 'digest_sent', null, null, '[1]') $$,
  '22023', null, 'a detail that is not an object is refused'
);
select ok(
  public.record_audit_event('00000000-0000-0000-0000-0000006880a1', 'owner',
    'owner_send_sign_in_link', '00000000-0000-0000-0000-0000006880a2', null,
    '{"sent": true}') > 0,
  'an owner event from an owner is recorded and answers its id'
);

-- ---------------------------------------------------------------------------
-- Change role
-- ---------------------------------------------------------------------------

select is(
  public.owner_set_role('00000000-0000-0000-0000-0000006880a2',
    '00000000-0000-0000-0000-0000006880a2', 'admin'),
  'not_owner', 'a p_owner who is not a platform owner is answered not_owner'
);
select is(
  (select role::text from public.profiles where id = '00000000-0000-0000-0000-0000006880a2'),
  'instructor', '... and the role did not change'
);

select is(
  public.owner_set_role('00000000-0000-0000-0000-0000006880a1',
    '00000000-0000-0000-0000-0000006880a2', 'admin'),
  'changed', 'the owner makes a teacher an admin'
);
select is(
  (select role::text from public.profiles where id = '00000000-0000-0000-0000-0000006880a2'),
  'admin', '... who is now an admin'
);
reset role;
select is(
  (select row(e.action, e.actor_kind, e.actor_profile_id, e.detail ->> 'from_role',
              e.detail ->> 'to_role', e.subject_org_id is not null)::text
     from private.audit_events e
    where e.subject_profile_id = '00000000-0000-0000-0000-0000006880a2'
      and e.action like '%role%'),
  row('owner_set_role', 'owner', '00000000-0000-0000-0000-0000006880a1'::uuid, 'instructor',
      'admin', true)::text,
  '... recorded once, as the owner''s, with no second row from the profile trigger'
);
set local role service_role;

select is(
  public.owner_set_role('00000000-0000-0000-0000-0000006880a1',
    '00000000-0000-0000-0000-0000006880a2', 'admin'),
  'unchanged', 'the role it already has is answered unchanged'
);
select is(
  public.owner_set_role('00000000-0000-0000-0000-0000006880a1',
    '00000000-0000-0000-0000-0000006880a2', 'student'),
  'invalid', 'nobody is made a student'
);
select is(
  public.owner_set_role('00000000-0000-0000-0000-0000006880a1',
    '00000000-0000-0000-0000-0000006880c1', 'instructor'),
  'student', 'a student is never made a teacher'
);
select is(
  public.owner_set_role('00000000-0000-0000-0000-0000006880a1',
    '00000000-0000-0000-0000-0000006880e1', 'admin'),
  'not_found', 'an account with no workspace role is answered not_found'
);

-- Two admins in the shared workspace: one may step down, the last may not.
select is(
  public.owner_set_role('00000000-0000-0000-0000-0000006880a1',
    '00000000-0000-0000-0000-0000006880a2', 'instructor'),
  'changed', 'an admin who is not the last one becomes a teacher'
);
select is(
  public.owner_set_role('00000000-0000-0000-0000-0000006880a1',
    '00000000-0000-0000-0000-0000006880b1', 'instructor'),
  'last_admin', 'the last admin of a workspace is not demoted'
);
select is(
  (select role::text from public.profiles where id = '00000000-0000-0000-0000-0000006880b1'),
  'admin', '... and stays an admin'
);

-- ---------------------------------------------------------------------------
-- Remove from the shared workspace
-- ---------------------------------------------------------------------------

select is(
  (select r.outcome from public.owner_remove_from_shared_workspace(
     '00000000-0000-0000-0000-0000006880a2', '00000000-0000-0000-0000-0000006880b2') r),
  'not_owner', 'a p_owner who is not a platform owner is answered not_owner'
);
select is(
  (select r.outcome from public.owner_remove_from_shared_workspace(
     '00000000-0000-0000-0000-0000006880a1', '00000000-0000-0000-0000-0000006880c1') r),
  'student', 'a student is not removed this way'
);
select is(
  (select r.outcome from public.owner_remove_from_shared_workspace(
     '00000000-0000-0000-0000-0000006880a1', '00000000-0000-0000-0000-0000006880d1') r),
  'not_shared', 'a teacher in a workspace of their own is answered not_shared'
);
select is(
  (select r.outcome from public.owner_remove_from_shared_workspace(
     '00000000-0000-0000-0000-0000006880a1', '00000000-0000-0000-0000-0000006880b1') r),
  'is_admin', 'an admin is answered is_admin, as remove_org_member answers'
);
select is(
  (select r.outcome from public.owner_remove_from_shared_workspace(
     '00000000-0000-0000-0000-0000006880a1', '00000000-0000-0000-0000-0000006880e1') r),
  'not_found', 'an account with no workspace is answered not_found'
);

create temp table removal on commit drop as
select r.outcome, r.org_id
  from public.owner_remove_from_shared_workspace(
         '00000000-0000-0000-0000-0000006880a1', '00000000-0000-0000-0000-0000006880b2') r;

select is((select outcome from removal), 'removed', 'the owner removes a teacher');
select ok(
  (select o.self_registered and o.founder_id = '00000000-0000-0000-0000-0000006880b2'
          and p.org_id = o.id and p.role = 'instructor'
          and o.id = (select org_id from removal)
     from public.profiles p join public.orgs o on o.id = p.org_id
    where p.id = '00000000-0000-0000-0000-0000006880b2'),
  '... who now teaches in a new workspace of their own, which they founded'
);
reset role;
select ok(
  not exists (select 1 from public.item_banks b where b.org_id = (select org_id from removal))
  and not exists (select 1 from public.classes c where c.org_id = (select org_id from removal)),
  '... and which is empty'
);
select is(
  (select count(*)::int from auth.sessions
    where user_id = '00000000-0000-0000-0000-0000006880b2'),
  0, '... and every session of theirs is ended'
);
select ok(
  (select revoked_at is not null from public.org_invites
    where email = 'removed-688@example.test'),
  '... and the invitation into the shared workspace waiting for them is revoked'
);
select is(
  (select string_agg(e.action || ':' || e.actor_kind, ',')
     from private.audit_events e
    where e.subject_profile_id = '00000000-0000-0000-0000-0000006880b2'),
  'owner_remove_from_shared_workspace:owner',
  '... recorded once, as the owner''s'
);
select ok(
  (select (e.detail ->> 'to_org')::uuid = (select org_id from removal)
          and e.detail ? 'from_org'
     from private.audit_events e
    where e.action = 'owner_remove_from_shared_workspace'),
  '... naming the workspace they left and the one they are in'
);
set local role service_role;

-- ---------------------------------------------------------------------------
-- Clear do-not-send
-- ---------------------------------------------------------------------------

select public.add_email_suppression('teacher-688@example.test', 'bounced');

select is(
  public.owner_clear_suppression('00000000-0000-0000-0000-0000006880a2',
    'teacher-688@example.test'),
  'not_owner', 'a p_owner who is not a platform owner is answered not_owner'
);
select is(public.is_email_suppressed('teacher-688@example.test'), true,
  '... and the address stays on the list');
select is(
  public.owner_clear_suppression('00000000-0000-0000-0000-0000006880a1', 'not an address'),
  'invalid', 'something that is not an address is answered invalid'
);
select is(
  public.owner_clear_suppression('00000000-0000-0000-0000-0000006880a1',
    'own-688@example.test'),
  'not_suppressed', 'an address not on the list is answered not_suppressed'
);
select is(
  public.owner_clear_suppression('00000000-0000-0000-0000-0000006880a1',
    ' Teacher-688@Example.test '),
  'cleared', 'the owner clears an address, in any case'
);
select is(public.is_email_suppressed('teacher-688@example.test'), false,
  '... which is no longer on the list');
reset role;
select is(
  (select row(e.actor_kind, e.detail ->> 'reason', position('@' in e.detail::text))::text
     from private.audit_events e
    where e.action = 'owner_clear_suppression'
      and e.subject_profile_id = '00000000-0000-0000-0000-0000006880a2'),
  row('owner', 'bounced', 0)::text,
  '... recorded as the owner''s, against the account, with the reason and no address'
);
set local role service_role;

-- ---------------------------------------------------------------------------
-- History
-- ---------------------------------------------------------------------------

select public.log_email_send('sign_in', 'teacher-688@example.test',
  '00000000-0000-0000-0000-0000006880a2', '00000000-0000-0000-0000-0000006880a1');

select throws_ok(
  $$ select * from public.owner_person_history('00000000-0000-0000-0000-0000006880a2',
       '00000000-0000-0000-0000-0000006880a2') $$,
  '42501', null, 'a p_owner who is not a platform owner is refused the history'
);
select ok(
  (select count(*) filter (where h.source = 'email') = 1
          and count(*) filter (where h.source = 'audit') >= 4
     from public.owner_person_history('00000000-0000-0000-0000-0000006880a1',
            '00000000-0000-0000-0000-0000006880a2') h),
  'the history has their email and their audit events'
);
select ok(
  (select bool_and(ordered)
     from (select h.at <= lag(h.at) over () or lag(h.at) over () is null as ordered
             from public.owner_person_history('00000000-0000-0000-0000-0000006880a1',
                    '00000000-0000-0000-0000-0000006880a2') h) s),
  '... newest first'
);
select ok(
  (select bool_and(position('@' in coalesce(h.detail::text, '')) = 0)
     from public.owner_person_history('00000000-0000-0000-0000-0000006880a1',
            '00000000-0000-0000-0000-0000006880a2') h),
  '... and no address in any detail'
);

-- ---------------------------------------------------------------------------
-- The paths that already existed now write their own rows
-- ---------------------------------------------------------------------------

select is(
  (select a.outcome from public.owner_add_person('00000000-0000-0000-0000-0000006880a1',
     'new-688@example.test', 'New Person', 'shared_workspace_teacher') a),
  'added', 'Add a person still adds'
);
reset role;
select is(
  (select row(e.actor_kind, e.actor_profile_id, e.detail ->> 'destination',
              e.subject_org_id is not null)::text
     from private.audit_events e
    where e.action = 'owner_add_person'
      and e.subject_profile_id = '00000000-0000-0000-0000-0000006880e1'),
  row('owner', '00000000-0000-0000-0000-0000006880a1'::uuid, 'shared_workspace_teacher',
      true)::text,
  '... and records it as the owner''s'
);

-- A founder removes their colleague, signed in as themselves.
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-0000-0000-0000006880f1", "role": "authenticated"}', true);
select is(public.remove_org_member('00000000-0000-0000-0000-0000006880f2'), 'removed',
  'a founder removes a colleague');
reset role;
select set_config('request.jwt.claims', '', true);
select is(
  (select row(e.action, e.actor_kind, e.actor_profile_id)::text
     from private.audit_events e
    where e.subject_profile_id = '00000000-0000-0000-0000-0000006880f2'),
  row('workspace_member_removed', 'teacher', '00000000-0000-0000-0000-0000006880f1'::uuid)::text,
  '... recorded as the founder''s removal'
);

-- An accepted invitation, and the move that comes with it.
insert into public.org_invites (org_id, email, token_hash, invited_by)
select p.org_id, 'own-688@example.test', repeat('b', 64), '00000000-0000-0000-0000-0000006880f1'
  from public.profiles p where p.id = '00000000-0000-0000-0000-0000006880f1';
update public.profiles
   set org_id = (select p.org_id from public.profiles p
                  where p.id = '00000000-0000-0000-0000-0000006880f1')
 where id = '00000000-0000-0000-0000-0000006880d1';
update public.org_invites
   set accepted_at = now(), accepted_by = '00000000-0000-0000-0000-0000006880d1'
 where token_hash = repeat('b', 64);

select is(
  (select string_agg(e.action || ':' || e.actor_kind, ',' order by e.id)
     from private.audit_events e
    where e.subject_profile_id = '00000000-0000-0000-0000-0000006880d1'),
  'workspace_moved:system,workspace_invite_accepted:teacher',
  'a move is recorded, and so is the accepted invitation, by the teacher who accepted it'
);

-- ---------------------------------------------------------------------------
-- The digest
-- ---------------------------------------------------------------------------

set local role service_role;
-- A sent email that bounced, and two grants: one ending in 3 days, one in 30.
select public.record_email_send(
  (select l.id from public.log_email_send('welcome', 'new-688@example.test',
     '00000000-0000-0000-0000-0000006880e1') l),
  're_688_bounce');
select public.set_email_status('re_688_bounce', 'bounced', 'hard');
reset role;
insert into public.access_grants (org_id, kind, reason, granted_by, expires_at)
select p.org_id, 'exempt', 'ends soon', 'test', now() + interval '3 days'
  from public.profiles p where p.id = '00000000-0000-0000-0000-0000006880f1';
insert into public.access_grants (org_id, kind, reason, granted_by, expires_at)
select (select org_id from removal), 'exempt', 'ends later', 'test', now() + interval '30 days';
set local role service_role;

-- Only this test's accounts: the seed's accounts were made moments ago too.
select ok(
  (select count(*) = 1 and bool_and(r.profile_id = '00000000-0000-0000-0000-0000006880e1')
     from public.owner_digest_rows(now() - interval '1 day') r
    where r.section = 'sign_up'
      and r.profile_id::text like '00000000-0000-0000-0000-000000688%'),
  'the digest lists the one sign-up of the last day'
);
select is(
  (select row(r.profile_id, r.detail)::text
     from public.owner_digest_rows(now() - interval '1 day') r where r.section = 'bounce'),
  row('00000000-0000-0000-0000-0000006880e1'::uuid, 'bounced')::text,
  'the digest lists the bounce, with its account'
);
select is(
  (select count(*)::int from public.owner_digest_rows(now() - interval '1 day') r
    where r.section = 'access_ending'),
  1, 'the digest lists free access ending within 14 days, and not the one ending in 30'
);
select ok(
  (select r.total >= 2 from public.owner_digest_rows(now() - interval '1 day') r
    where r.section = 'sends'),
  'the digest counts the day''s sends'
);
select is(
  (select count(*)::int from public.owner_digest_rows(now() + interval '1 hour') r
    where r.section in ('sign_up', 'bounce')),
  0, 'nothing new since a later time: no sign-up and no bounce'
);
select is(
  (select string_agg(r.email, ',') from public.owner_digest_recipients() r),
  'Owner688@Example.test', 'the digest goes to every platform owner, and only to them'
);
reset role;

-- ---------------------------------------------------------------------------
-- The job
-- ---------------------------------------------------------------------------

select is(private.schedule_owner_digest(), 'no_pg_cron',
  'scheduling the digest on a database without pg_cron answers no_pg_cron');
select is(private.call_owner_digest_route(), 'no_pg_net',
  'calling the digest route without pg_net answers no_pg_net');

select * from finish();
rollback;
