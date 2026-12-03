-- Semester codes (#663, milestone S17: Plans, ADR 0020). Owner decisions 2026-12-02: the
-- semester pass (Individual $69, Team $199, one payment, 5 months, no renewal) is never
-- advertised. The owner gives a prospect a single-use code; the founder types it in Billing,
-- pays once through Stripe Checkout, and the webhook grants the pass. Students never pay.
--
-- Modelled on beta passes (20261028000000_beta_passes.sql): issued, listed and revoked by the
-- owner's script (`scripts/offer-code.mjs`) with the secret key; checked by a Server Function
-- that has verified the account with Supabase Auth and counted the request on the shared rate
-- limiter; every refusal is one error.
--
-- BILLING ENFORCEMENT IS UNCHANGED. A semester grant counts for private.org_has_access like any
-- other unrevoked, unexpired grant (20261203000100_plans.sql), and decides the plan and teacher
-- cap below a subscription and above the legacy grants (private.org_plan).
--
-- ---------------------------------------------------------------------------
-- The code
-- ---------------------------------------------------------------------------
--
-- `SEM-XXXX-XXXX-XXXX`: twelve symbols of Crockford's base32 (0-9 and A-Z without I, L, O, U),
-- each drawn from Node's CSPRNG by the script, so 60 random bits. Short enough to read out or
-- type from an email, which a 192-bit link is not. Only its digest is stored: SHA-256 of the
-- canonical form (upper case, with its three hyphens), as 64 lower-case hex digits.
--
-- Typed input is made canonical here (private.offer_code_digest) before it is hashed: upper
-- case, everything but letters and digits dropped, then O read as 0 and I and L as 1, as
-- Crockford specifies; the SEM prefix may be left off. A U, or the wrong length, is no code.
--
-- 60 bits do not stand alone: a guess is checked only by check_offer_code, which only the server
-- calls, after it has counted the request against the per-network limit (10 in 15 minutes,
-- `src/lib/billing/offerCodeLimit.ts`); a code also expires 30 days after issue and works once.
--
-- ---------------------------------------------------------------------------
-- The contract
-- ---------------------------------------------------------------------------
--
-- public.issue_offer_code(p_code_hash text, p_offer text, p_email text, p_note text,
--                         p_created_by text)
--   returns table (status text, code_id uuid, expires_at timestamptz), one row. SERVICE ROLE ONLY
--   status 'issued'; 'invalid_email' for a bound address that is not one bare address (the rule
--   create_org_invite uses; null or blank binds none); 'duplicate' for a digest already issued.
--   Raises 22023 for a digest that is not 64 hex digits (so a code passed by mistake is never
--   stored), an offer other than individual_semester or team_semester, and a note over 500.
--
-- public.list_offer_codes()                                                  SERVICE ROLE ONLY
--   Every code, newest first: id, offer, email, note, created_by, created_at, expires_at,
--   used_at, used_by, used_org, workspace_name, checkout_session_id, revoked_at, state
--   ('pending', 'expired', 'used', 'revoked') and grant_active (the workspace it was used for
--   has an open semester pass now). Never the digest.
--
-- public.revoke_offer_code(p_id uuid, p_code_hash text)
--   returns table (revoked integer), one row.                                SERVICE ROLE ONLY
--   Revokes the unused, unrevoked code with that id or that digest. A used code is left as it
--   is: it has been paid for, and its pass is not taken back here. Twice revokes nothing.
--
-- public.check_offer_code(p_user uuid, p_code text)
--   returns table (code_id uuid, offer text), one row.                       SERVICE ROLE ONLY
--   `p_user` is the account the Server Function verified with `auth.getUser()`. Answers the
--   offer, or raises PT403 'this code cannot be used' for every refusal: an unknown or malformed
--   code, a used, revoked or expired one, an address other than the one it is bound to, an
--   account that did not start its workspace (orgs.founder_id) or does not teach, a shared
--   workspace, and a workspace with a live subscription (trialing, active or past_due in this
--   deployment's livemode). Marks nothing: the code is used when the payment lands.
--
-- public.grant_semester(p_org uuid, p_code_id uuid, p_checkout_session_id text)
--   returns text: 'granted' or 'already_granted'.                            SERVICE ROLE ONLY
--   The webhook's (and the Checkout return page's) answer to a paid Checkout Session whose
--   metadata names the code. One `semester` grant: plan and teacher cap from billing_prices for
--   the offer's lookup key, granted_by 'offer_code:<id>', source_ref the session id. Five months:
--     * no open semester pass: from now;
--     * an open one (unrevoked, unexpired): from its expires_at, so paying early loses nothing.
--       The old grant is closed (revoked_at) and the new one carries the whole term, so each
--       session keeps its own row and source_ref, and a replay of either stays a no-op;
--     * an expired one that was never revoked: closed, and the new term starts now.
--   The code is marked used (used_at, used_by the workspace's founder, used_org, the session)
--   unless it already was. Idempotent on the session id: a second call changes nothing.
--   It grants even for a code that is used, revoked or expired by now: the payment was taken.
--   Raises P0002 for an unknown workspace or code, 22023 for a reference that is not a Checkout
--   Session id.
--
-- Safe to replay: the table and its indexes are made only if missing and every function is
-- `create or replace` with its grants restated. Depends on 20261203000100 (semester grants,
-- source_ref, billing_prices) and 20261027000000 (workspace_billing, billing_config).

-- ---------------------------------------------------------------------------
-- The table
-- ---------------------------------------------------------------------------

create table if not exists private.offer_codes (
  id uuid primary key default gen_random_uuid(),
  code_hash text not null check (code_hash ~ '^[0-9a-f]{64}$'),
  offer text not null check (offer in ('individual_semester', 'team_semester')),
  -- Lower case and trimmed; null binds the code to no address.
  email text check (email is null or (email = lower(btrim(email)) and length(email) between 3 and 254)),
  created_by text not null check (length(created_by) between 1 and 100),
  note text check (note is null or length(note) <= 500),
  created_at timestamptz not null default now(),
  -- When an unused code stops working. The pass it buys has its own end.
  expires_at timestamptz not null default (now() + interval '30 days'),
  used_at timestamptz,
  used_by uuid references public.profiles (id) on delete set null,
  used_org uuid references public.orgs (id) on delete set null,
  checkout_session_id text,
  revoked_at timestamptz,
  constraint offer_codes_code_hash_key unique (code_hash),
  constraint offer_codes_checkout_session_id_key unique (checkout_session_id)
);

comment on table private.offer_codes is
  'Owner-issued single-use codes for a semester pass (#663, ADR 0020). Read and written only by '
  'issue_offer_code, list_offer_codes, revoke_offer_code, check_offer_code and grant_semester.';
comment on column private.offer_codes.code_hash is
  'SHA-256 of the canonical code SEM-XXXX-XXXX-XXXX, hex. The code itself is never stored.';

create index if not exists offer_codes_used_by_idx on private.offer_codes (used_by);
create index if not exists offer_codes_used_org_idx on private.offer_codes (used_org);

alter table private.offer_codes enable row level security;
revoke all on private.offer_codes from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- The digest of a typed code
-- ---------------------------------------------------------------------------

create or replace function private.offer_code_digest(p_code text) returns text
language plpgsql immutable set search_path = ''
as $$
declare
  compact text := regexp_replace(upper(left(coalesce(p_code, ''), 64)), '[^A-Z0-9]', '', 'g');
  body text;
begin
  if length(compact) = 15 and left(compact, 3) = 'SEM' then
    body := substr(compact, 4);
  elsif length(compact) = 12 then
    body := compact;
  else
    return null;
  end if;
  body := translate(body, 'OIL', '011');
  if body !~ '^[0-9A-HJKMNP-TV-Z]{12}$' then
    return null;
  end if;
  return encode(sha256(convert_to(
    'SEM-' || substr(body, 1, 4) || '-' || substr(body, 5, 4) || '-' || substr(body, 9, 4),
    'UTF8')), 'hex');
end;
$$;

revoke all on function private.offer_code_digest(text)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Issuing
-- ---------------------------------------------------------------------------

create or replace function public.issue_offer_code(
  p_code_hash text,
  p_offer text,
  p_email text,
  p_note text,
  p_created_by text
) returns table (status text, code_id uuid, expires_at timestamptz)
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  address text := lower(regexp_replace(left(coalesce(p_email, ''), 320), '^\s+|\s+$', '', 'g'));
  digest text := coalesce(p_code_hash, '');
  clean_note text := nullif(btrim(coalesce(p_note, '')), '');
  new_id uuid;
  new_expiry timestamptz;
begin
  if digest !~ '^[0-9a-f]{64}$' then
    raise exception 'the code digest must be 64 lower-case hex digits' using errcode = '22023';
  end if;
  if p_offer is null or p_offer not in ('individual_semester', 'team_semester') then
    raise exception 'the offer must be individual_semester or team_semester'
      using errcode = '22023';
  end if;
  if length(clean_note) > 500 then
    raise exception 'the note is over 500 characters' using errcode = '22023';
  end if;

  if address <> '' and (
    length(address) > 254
    or address ~ '[<>",;()\\[:cntrl:]\u0001-\u001F\u007F-\u009F]'
    or address !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
  ) then
    return query select 'invalid_email'::text, null::uuid, null::timestamptz;
    return;
  end if;

  insert into private.offer_codes as o (code_hash, offer, email, note, created_by)
  values (digest, p_offer, nullif(address, ''), clean_note,
          coalesce(nullif(btrim(p_created_by), ''), 'owner'))
  on conflict (code_hash) do nothing
  returning o.id, o.expires_at into new_id, new_expiry;

  if new_id is null then
    return query select 'duplicate'::text, null::uuid, null::timestamptz;
    return;
  end if;
  return query select 'issued'::text, new_id, new_expiry;
end;
$$;

revoke all on function public.issue_offer_code(text, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.issue_offer_code(text, text, text, text, text) to service_role;

-- ---------------------------------------------------------------------------
-- Listing
-- ---------------------------------------------------------------------------

create or replace function public.list_offer_codes()
returns table (
  id uuid,
  offer text,
  email text,
  note text,
  created_by text,
  created_at timestamptz,
  expires_at timestamptz,
  used_at timestamptz,
  used_by uuid,
  used_org uuid,
  workspace_name text,
  checkout_session_id text,
  revoked_at timestamptz,
  state text,
  grant_active boolean
)
language sql stable security definer set search_path = ''
as $$
  select c.id,
         c.offer,
         c.email,
         c.note,
         c.created_by,
         c.created_at,
         c.expires_at,
         c.used_at,
         c.used_by,
         c.used_org,
         o.name,
         c.checkout_session_id,
         c.revoked_at,
         case
           when c.used_at is not null then 'used'
           when c.revoked_at is not null then 'revoked'
           when c.expires_at <= now() then 'expired'
           else 'pending'
         end,
         exists (
           select 1 from public.access_grants g
            where g.org_id = c.used_org
              and g.kind = 'semester'
              and g.revoked_at is null
              and (g.expires_at is null or g.expires_at > now())
         )
    from private.offer_codes c
    left join public.orgs o on o.id = c.used_org
   order by c.created_at desc, c.id;
$$;

revoke all on function public.list_offer_codes() from public, anon, authenticated;
grant execute on function public.list_offer_codes() to service_role;

-- ---------------------------------------------------------------------------
-- Revoking
-- ---------------------------------------------------------------------------

create or replace function public.revoke_offer_code(p_id uuid, p_code_hash text)
returns table (revoked integer)
language plpgsql security definer set search_path = ''
as $$
declare
  changed integer;
begin
  update private.offer_codes c
     set revoked_at = now()
   where (c.id = p_id or c.code_hash = p_code_hash)
     and c.used_at is null
     and c.revoked_at is null;
  get diagnostics changed = row_count;
  return query select changed;
end;
$$;

revoke all on function public.revoke_offer_code(uuid, text) from public, anon, authenticated;
grant execute on function public.revoke_offer_code(uuid, text) to service_role;

-- ---------------------------------------------------------------------------
-- Checking
-- ---------------------------------------------------------------------------

create or replace function public.check_offer_code(p_user uuid, p_code text)
returns table (code_id uuid, offer text)
language plpgsql stable security definer set search_path = ''
as $$
declare
  digest text := private.offer_code_digest(p_code);
  found_code uuid;
  code_offer text;
  code_address text;
  code_used timestamptz;
  code_revoked timestamptz;
  code_expires timestamptz;
  account_email text;
  account_role public.org_role;
  account_org uuid;
  org_founder uuid;
  org_open boolean;
  subscribed boolean;
begin
  if digest is not null then
    select c.id, c.offer, c.email, c.used_at, c.revoked_at, c.expires_at
      into found_code, code_offer, code_address, code_used, code_revoked, code_expires
      from private.offer_codes c
     where c.code_hash = digest;
  end if;

  select lower(btrim(u.email::text)) into account_email from auth.users u where u.id = p_user;
  select p.role, p.org_id into account_role, account_org
    from public.profiles p where p.id = p_user;
  select o.founder_id, o.self_registered into org_founder, org_open
    from public.orgs o where o.id = account_org;
  select exists (
    select 1 from public.workspace_billing b
     where b.org_id = account_org
       and b.status in ('trialing', 'active', 'past_due')
       and b.livemode = (select c.livemode from private.billing_config c where c.id)
  ) into subscribed;

  -- One test, one answer: nothing about which part failed leaves this function.
  if found_code is null
     or code_used is not null
     or code_revoked is not null
     or code_expires <= now()
     or account_email is null
     or (code_address is not null and account_email is distinct from code_address)
     or account_role is null
     or account_role not in ('instructor', 'admin')
     or account_org is null
     or not coalesce(org_open, false)
     or org_founder is distinct from p_user
     or subscribed then
    raise exception 'this code cannot be used' using errcode = 'PT403';
  end if;

  return query select found_code, code_offer;
end;
$$;

revoke all on function public.check_offer_code(uuid, text) from public, anon, authenticated;
grant execute on function public.check_offer_code(uuid, text) to service_role;

-- ---------------------------------------------------------------------------
-- Granting
-- ---------------------------------------------------------------------------

create or replace function public.grant_semester(
  p_org uuid,
  p_code_id uuid,
  p_checkout_session_id text
) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  session_id text := coalesce(p_checkout_session_id, '');
  org_founder uuid;
  code_offer text;
  price_plan text;
  price_cap integer;
  open_grant uuid;
  open_until timestamptz;
  starts timestamptz := now();
begin
  if session_id !~ '^cs_(test|live)_[A-Za-z0-9]{1,250}$' then
    raise exception 'not a Checkout Session id' using errcode = '22023';
  end if;

  -- Serializes this workspace's grants, so two sessions landing at once extend one another.
  select o.founder_id into org_founder from public.orgs o where o.id = p_org for no key update;
  if not found then
    raise exception 'no workspace has that id' using errcode = 'P0002';
  end if;

  if exists (select 1 from public.access_grants g where g.source_ref = session_id) then
    return 'already_granted';
  end if;

  select c.offer into code_offer from private.offer_codes c where c.id = p_code_id for update;
  if not found then
    raise exception 'no code has that id' using errcode = 'P0002';
  end if;

  select pr.plan, pr.teacher_cap into price_plan, price_cap
    from private.billing_prices pr
   where pr.lookup_key = case code_offer
                           when 'individual_semester' then 'learn_individual_semester_v1'
                           else 'learn_team_semester_v1'
                         end;
  if not found then
    raise exception 'no semester price for the offer' using errcode = 'P0002';
  end if;

  select g.id, g.expires_at into open_grant, open_until
    from public.access_grants g
   where g.org_id = p_org and g.kind = 'semester' and g.revoked_at is null
     for update;
  if open_grant is not null then
    starts := greatest(coalesce(open_until, now()), now());
    update public.access_grants set revoked_at = now() where id = open_grant;
  end if;

  insert into public.access_grants
    (org_id, kind, plan, teacher_cap, expires_at, reason, granted_by, source_ref)
  values
    (p_org, 'semester', price_plan, price_cap, starts + interval '5 months',
     case when open_grant is null then 'semester pass' else 'semester pass, extended' end,
     'offer_code:' || p_code_id::text, session_id);

  update private.offer_codes
     set used_at = now(), used_by = org_founder, used_org = p_org,
         checkout_session_id = session_id
   where id = p_code_id and used_at is null;

  return 'granted';
end;
$$;

revoke all on function public.grant_semester(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.grant_semester(uuid, uuid, text) to service_role;
