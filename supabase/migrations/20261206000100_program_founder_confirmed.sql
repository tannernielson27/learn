-- Program grants (#664) find a school's workspace by its founder's address. Sign-up never waits
-- for the address to be confirmed (S13), so someone could register a school's address first and
-- start a workspace with it; a trial or contract issued to that address would then go to them.
-- From here an address counts as a founder only once it is confirmed: an unconfirmed one reads
-- as 'unknown_founder', and the owner asks the teacher to confirm before trying again.
create or replace function private.program_founder_org(p_email text) returns uuid
language sql stable security definer set search_path = ''
as $$
  select o.id
    from auth.users u
    join public.profiles p on p.id = u.id
    join public.orgs o on o.id = p.org_id and o.founder_id = p.id
   where lower(btrim(u.email::text))
           = lower(regexp_replace(left(coalesce(p_email, ''), 320), '^\s+|\s+$', '', 'g'))
     and u.email_confirmed_at is not null
     and p.role in ('instructor', 'admin')
   limit 1;
$$;

revoke all on function private.program_founder_org(text)
  from public, anon, authenticated, service_role;
