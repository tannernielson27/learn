-- A student leaves a class on their own (#709).
--
-- Until now only a teacher could take a student off a class: a delete on public.class_members
-- under the authors' policy. A student has no delete policy of their own (#205 left that out on
-- purpose), and a plain self-delete would not be enough anyway, because every delete fires
-- private.record_class_removal, which writes a private.class_removals row, and admit_to_class
-- refuses anyone with one. A student who left would then be locked out of the class for good,
-- although the account page tells them they can rejoin with the join code.
--
-- What this migration does:
--
--   1. private.class_removals.left_by_student. False for every row written so far and for every
--      row a teacher's Remove writes from here on. True only for a row leave_class marks.
--   2. public.leave_class(p_class_id uuid) returns text. Security definer, search_path pinned,
--      granted to authenticated only. It deletes the caller's own membership of that class and
--      nothing else: the profile is auth.uid(), never an argument. 'left' when a row went,
--      'not_member' when the caller had none (a class they are not in, a class that does not
--      exist, or a second tap). The removal trigger still writes its row, and the function marks
--      it as the student's own, unless a teacher's removal was already on record for that pair
--      (an owner put the student back by hand without clearing it): that stays a teacher's
--      removal.
--   3. private.admit_to_class, 20261011000000's function with one change, marked: a removal the
--      student made themselves does not refuse them, and joining again clears it. A teacher's
--      removal still refuses them by every way in (link, code, invited sign-up).
--
-- What leaving keeps, on purpose. The student's assignment attempts, practice runs and live
-- session answers are theirs and the class's record; none is deleted. Because the removal row
-- stays (marked), the teacher's assignment report and class progress keep listing the student
-- with their work, in the same group as a student the teacher removed. The roster
-- (class_roster) lists members only, so it stops listing them at once.
--
-- What leaving stops. Everything that asks private.is_current_member or private.is_class_member
-- now answers false for the pair: assignments and their attempts, practice shares, and linking
-- to the class's live sessions. Pending assignment reminders are dropped by
-- claim_assignment_reminders before the next send (reminder_owed asks is_current_member), and
-- enqueue never adds new ones (it joins class_members). A live session the student is already
-- in keeps their participant: its token is checked by secret, not membership, so the student
-- can finish the session they are in; a new join is anonymous, as any guest's is.
--
-- The demo account is refused in the app, not here: the database does not know which account
-- the deployment calls the demo.
--
-- Deploy order: this goes before the app that calls leave_class (docs/05 section 7.2). An app
-- ahead of it gets "the function does not exist" and says the class could not be left.
--
-- Safe to replay: `add column if not exists`, `create or replace` with the same signatures, and
-- grants that are idempotent.

-- ---------------------------------------------------------------------------
-- 1. Whose removal it was
-- ---------------------------------------------------------------------------

alter table private.class_removals
  add column if not exists left_by_student boolean not null default false;

-- ---------------------------------------------------------------------------
-- 2. Leaving
-- ---------------------------------------------------------------------------

create or replace function public.leave_class(p_class_id uuid) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  removed_before boolean;
begin
  if caller is null then
    raise exception 'leave_class needs a signed-in account' using errcode = '42501';
  end if;

  -- The caller's own row, locked so two taps cannot both delete it.
  perform 1 from public.class_members m
   where m.class_id = p_class_id and m.profile_id = caller
   for update;
  if not found then
    return 'not_member';
  end if;

  removed_before := exists (
    select 1 from private.class_removals r
     where r.class_id = p_class_id and r.profile_id = caller
  );

  delete from public.class_members m
   where m.class_id = p_class_id and m.profile_id = caller;

  -- private.record_class_removal has just written the row (on conflict do nothing).
  if not removed_before then
    update private.class_removals r
       set left_by_student = true
     where r.class_id = p_class_id and r.profile_id = caller;
  end if;

  return 'left';
end;
$$;

revoke all on function public.leave_class(uuid) from public, anon, authenticated, service_role;
grant execute on function public.leave_class(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Joining again
-- ---------------------------------------------------------------------------

-- 'joined'     the account is (now, or already was) a member.
-- 'instructor' the account is an instructor or admin; nothing changed. Never demoted.
-- 'invalid'    no such class, no such profile, a student an author removed from this class, or
--              a class of a workspace marked emptied; nothing changed.
create or replace function private.admit_to_class(account uuid, target_class uuid) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  class_org uuid;
  org_emptied timestamptz;
  account_role public.org_role;
begin
  select c.org_id into class_org from public.classes c where c.id = target_class;
  if class_org is null then
    return 'invalid';
  end if;

  select p.role into account_role
    from public.profiles p where p.id = account
    for update;
  if not found then
    return 'invalid';
  end if;

  if account_role in ('instructor', 'admin') then
    return 'instructor';
  end if;

  -- Profile, then org, the order accept_org_invite takes them in. Held to the end of the
  -- transaction, so the last teacher's move either sees this student or is seen by them.
  select o.emptied_at into org_emptied
    from public.orgs o where o.id = class_org
    for share;
  if not found or org_emptied is not null then
    return 'invalid';
  end if;

  -- Taken off this class by an author: the link they still hold no longer lets them in.
  -- Changed (#709): a removal the student made themselves (leave_class) does not count.
  if exists (select 1 from private.class_removals r
             where r.class_id = target_class and r.profile_id = account
               and not r.left_by_student) then
    return 'invalid';
  end if;
  if account_role is null then
    update public.profiles set org_id = class_org, role = 'student' where id = account;
  end if;

  -- Added (#709): back in, so the record of having left goes.
  delete from private.class_removals r
   where r.class_id = target_class and r.profile_id = account and r.left_by_student;

  insert into public.class_members (class_id, profile_id)
  values (target_class, account)
  on conflict do nothing;
  return 'joined';
end;
$$;

revoke all on function private.admit_to_class(uuid, uuid)
  from public, anon, authenticated, service_role;
