-- Changing the sign-in email from the account page (#704, ADR 0022 §3).
--
-- The app makes both confirmation links with the service role's `auth.admin.generateLink`
-- (`email_change_current`, `email_change_new`) and sends them, and the notice to the old address
-- once the change is done, through its own mailer (src/lib/auth/emailChange.ts). GoTrue sends
-- none of them. This file adds what the database needs for that:
--
--   1. Three email log kinds, so each of those sends is logged under its own name:
--      `email_change_current`, `email_change_new` and `email_changed`. The TypeScript list
--      (`EMAIL_KINDS` in src/lib/email/send.ts) gains the same three.
--   2. `public.cancel_my_email_change()`, the account page's Cancel. GoTrue has no endpoint that
--      drops a pending change, so this does what confirming one does to the change columns
--      (`ConfirmEmailChange` in GoTrue's models/user.go) without moving the address: it blanks
--      `email_change` and both tokens on the caller's own `auth.users` row and deletes the two
--      email-change rows in `auth.one_time_tokens`, which is where `verifyOtp` looks a token hash
--      up. Both links then fail like any spent link.
--
-- Who can reach it: `authenticated` only, and only ever for `auth.uid()`; nothing the caller
-- passes chooses the account. It answers whether there was a change to cancel.
--
-- Safe to replay: `add value if not exists`, and the function is replaced. An enum value added
-- here is not used in this file, so it may run inside the migration's transaction (Postgres 12+).

alter type private.email_kind add value if not exists 'email_change_current';
alter type private.email_kind add value if not exists 'email_change_new';
alter type private.email_kind add value if not exists 'email_changed';

create or replace function public.cancel_my_email_change()
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  changed integer;
begin
  if me is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;

  update auth.users u
     set email_change = '',
         email_change_token_current = '',
         email_change_token_new = '',
         email_change_confirm_status = 0
   where u.id = me
     and coalesce(u.email_change, '') <> '';
  get diagnostics changed = row_count;

  delete from auth.one_time_tokens t
   where t.user_id = me
     and t.token_type in ('email_change_token_current', 'email_change_token_new');

  return changed > 0;
end;
$$;

revoke all on function public.cancel_my_email_change() from public, anon, service_role;
grant execute on function public.cancel_my_email_change() to authenticated;
