-- Email preferences and one-click unsubscribe (#707, S19).
--
-- Owner decisions: a person can switch off optional mail; payment, security and sign-in mail
-- always sends, with no switch. Every optional email carries a one-click unsubscribe link.
--
-- Which email kinds are optional, and under which category, is decided in one typed table in the
-- app (`EMAIL_KIND_POLICY`, src/lib/email/kinds.ts). The database only knows the categories: one
-- boolean column per category on `public.email_preferences`. Today there is one:
--
--   assignment_reminders   "Week 5 is open" and "Week 5 closes tomorrow" (kind `reminder`)
--
-- ---------------------------------------------------------------------------
-- The table
-- ---------------------------------------------------------------------------
--
-- One row per account, made the first time someone changes a switch. No row means every
-- category is on, and every column defaults to on, so nothing changes for anyone until they
-- choose. RLS lets a person read, make and change their own row only; the column grants let them
-- write the switches and nothing else. anon has nothing.
--
-- ---------------------------------------------------------------------------
-- Functions the server calls (service_role only)
-- ---------------------------------------------------------------------------
--
-- `log_optional_email_send` is `log_email_send` (20261207000100_email_log) for an optional kind:
-- when the account has switched the category off, it writes the row as `suppressed` with
-- error_kind `opted_out` and answers `opted_out`, and the app sends nothing; otherwise it is
-- `log_email_send` itself. One call, so the check and the row cannot disagree. No new email
-- status: an opted-out row is a suppressed row whose error_kind says why.
--
-- `set_email_preference` is what the public unsubscribe route calls after it has checked the
-- signed link: the route has no session, so it writes through the service role, and only this.
--
-- Safe to replay: the table, policies and functions are created only if missing or replaced, and
-- the grants are restated.

create table if not exists public.email_preferences (
  profile_id uuid primary key references public.profiles (id) on delete cascade,
  assignment_reminders boolean not null default true,
  updated_at timestamptz not null default now()
);

alter table public.email_preferences enable row level security;

drop policy if exists "people read their own email preferences" on public.email_preferences;
create policy "people read their own email preferences" on public.email_preferences
  for select to authenticated
  using (profile_id = (select auth.uid()));

drop policy if exists "people make their own email preferences" on public.email_preferences;
create policy "people make their own email preferences" on public.email_preferences
  for insert to authenticated
  with check (profile_id = (select auth.uid()));

drop policy if exists "people change their own email preferences" on public.email_preferences;
create policy "people change their own email preferences" on public.email_preferences
  for update to authenticated
  using (profile_id = (select auth.uid()))
  with check (profile_id = (select auth.uid()));

-- The switches and nothing else: no delete, no writing updated_at or someone else's id after the
-- fact (the policies pin profile_id to the caller on insert).
revoke all on public.email_preferences from public, anon, authenticated, service_role;
grant select on public.email_preferences to authenticated;
grant insert (profile_id, assignment_reminders) on public.email_preferences to authenticated;
grant update (assignment_reminders) on public.email_preferences to authenticated;

-- updated_at follows every change, whoever makes it.
create or replace function private.touch_email_preferences()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

revoke all on function private.touch_email_preferences()
  from public, anon, authenticated, service_role;

drop trigger if exists email_preferences_touch on public.email_preferences;
create trigger email_preferences_touch
  before update on public.email_preferences
  for each row execute function private.touch_email_preferences();

-- Whether an account gets a category. True for no row, an unknown account or no account at all:
-- an optional email to nobody in particular has nobody to ask. Raises 22023 on an unknown category.
create or replace function private.email_category_on(p_profile_id uuid, p_category text)
returns boolean
language plpgsql stable security definer set search_path = ''
as $$
declare
  answer boolean;
begin
  if p_category is distinct from 'assignment_reminders' then
    raise exception 'unknown email category' using errcode = '22023';
  end if;
  if p_profile_id is null then
    return true;
  end if;
  select p.assignment_reminders into answer
    from public.email_preferences p
   where p.profile_id = p_profile_id;
  return coalesce(answer, true);
end;
$$;

revoke all on function private.email_category_on(uuid, text)
  from public, anon, authenticated, service_role;

-- `log_email_send` for an optional kind (see the top of this file). Answers one row:
--   status 'queued'      send it, then call record_email_send with the outcome
--   status 'suppressed'  the address is on the do-not-send list; send nothing
--   status 'opted_out'   the account switched this category off; send nothing (the row is
--                        'suppressed' with error_kind 'opted_out')
-- Raises 22023 on an unknown kind or category, or a missing address.
create or replace function public.log_optional_email_send(
  p_kind text,
  p_category text,
  p_recipient_email text,
  p_profile_id uuid default null,
  p_caused_by uuid default null
)
returns table (id uuid, status text)
language plpgsql security definer set search_path = ''
as $$
declare
  kind_value private.email_kind;
  recipient text := btrim(coalesce(p_recipient_email, ''));
  new_id uuid;
begin
  if p_kind is null or not (p_kind = any (enum_range(null::private.email_kind)::text[])) then
    raise exception 'unknown email kind' using errcode = '22023';
  end if;
  kind_value := p_kind::private.email_kind;
  if length(recipient) < 3 or length(recipient) > 320 then
    raise exception 'no recipient' using errcode = '22023';
  end if;

  if private.email_category_on(p_profile_id, p_category) then
    return query select l.id, l.status
      from public.log_email_send(p_kind, recipient, p_profile_id, p_caused_by) as l;
    return;
  end if;

  insert into private.email_log as l (kind, recipient_email, profile_id, caused_by, status, error_kind)
  values (
    kind_value,
    recipient,
    (select p.id from public.profiles p where p.id = p_profile_id),
    p_caused_by,
    'suppressed',
    'opted_out'
  )
  returning l.id into new_id;

  return query select new_id, 'opted_out'::text;
end;
$$;

revoke all on function public.log_optional_email_send(text, text, text, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.log_optional_email_send(text, text, text, uuid, uuid)
  to service_role;

-- Switches one category on or off for one account: the unsubscribe route, after it has checked
-- the signed link. Answers nothing either way, so the route cannot tell an account that exists
-- from one that does not. Raises 22023 on an unknown category.
create or replace function public.set_email_preference(
  p_profile_id uuid,
  p_category text,
  p_enabled boolean
)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_category is distinct from 'assignment_reminders' then
    raise exception 'unknown email category' using errcode = '22023';
  end if;
  if p_enabled is null then
    raise exception 'no setting' using errcode = '22023';
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_profile_id) then
    return;
  end if;
  insert into public.email_preferences as e (profile_id, assignment_reminders)
  values (p_profile_id, p_enabled)
  on conflict (profile_id) do update
    set assignment_reminders = excluded.assignment_reminders;
end;
$$;

revoke all on function public.set_email_preference(uuid, text, boolean)
  from public, anon, authenticated;
grant execute on function public.set_email_preference(uuid, text, boolean) to service_role;
