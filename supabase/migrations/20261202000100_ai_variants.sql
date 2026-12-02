-- Write a variant (#623, ADR 0018 rule 3 and decisions 7, 8, 10 and 11).
--
-- What changes
-- ------------
--   public.items.answer_key_confirmed  boolean not null default true
--       False on a variant until its teacher presses Confirm answer key. Every existing item, and
--       every item any other path writes (the editor, import, AI import, the sample quiz, a case
--       study), takes the default: only a key the AI wrote starts unconfirmed. Kept beside the item
--       rather than in it, and never named by a save, so an editor cannot drop it by accident.
--   public.items.variant_of            uuid, null for anything but a variant
--       The question the variant was written from. A composite foreign key to (id, org_id), so the
--       source is always a question of the same workspace; `on delete set null (variant_of)` keeps
--       the variant when its source is deleted (the bank's cascade, the only delete there is).
--   items_variant_of_org_idx            the foreign key's index, partial: almost every row is null.
--   private.guard_variant_marks()       before insert or update on public.items, as the caller:
--       - an item whose key is not confirmed is never published, by any path (the editor, a direct
--         PostgREST update, a case study's publish, service_role): 23514;
--       - an existing item's source cannot be changed to another question; it may only be
--         cleared, which the foreign key does itself: 22023.
--   public.duplicate_item(uuid)
--       Restated from 20261201000100_ai_drafted_marks.sql with one change: the copy also copies
--       `answer_key_confirmed` and `variant_of`, so a copy of an unconfirmed variant is still
--       unconfirmed and still says where it came from (decision 10). Still security invoker with an
--       empty search_path, executable by authenticated and not by public or anon.
--       duplicate_case_study is not restated: a case study step is never a variant, and its steps
--       take the default.
--
-- Not mirrored on item_versions: a version is written only when the item is published, which the
-- guard allows only once the key is confirmed, so every version's key was confirmed; and the
-- source is shown from the item, not from history.
--
-- Author-only, never shown to students (decision 7)
-- ---------------------------------------------------
-- The columns sit beside `content`, `answer_key` and `rationale`, not inside them, so the item
-- contract (ADR 0004) and learn.v1 do not change and no student projection reads them. As
-- 20261201000100 checked: the only permissive policy on public.items is "authors manage items",
-- no migration grants a student select on it, and every definer function that reads items for a
-- student (live sessions, assignments, practice, review, stats) names its columns; none names
-- these. Live sessions and assignments take published questions only (private.quiz_run_set, and
-- start_session for a case study), as practice does (`status = 'published'`), so with the guard an
-- unconfirmed variant can reach none of them.
--
-- Backward compatible with the app deployed before it (docs/05 §7.1): that app never names the
-- columns, every write it makes takes the defaults, and its duplicate_item calls keep working.

alter table public.items
  add column answer_key_confirmed boolean not null default true,
  add column variant_of uuid,
  add constraint items_variant_of_fkey foreign key (variant_of, org_id)
    references public.items (id, org_id) on delete set null (variant_of),
  add constraint items_variant_of_not_self check (variant_of is distinct from id);

create index items_variant_of_org_idx on public.items (variant_of, org_id)
  where variant_of is not null;

comment on column public.items.answer_key_confirmed is
  'Author-only (#623, ADR 0018 rule 3): false while a key the AI wrote waits for the teacher''s '
  'Confirm answer key. Such an item is never published (items_guard_variant_marks). Never in '
  'learn.v1 or any student projection.';

comment on column public.items.variant_of is
  'Author-only (#623, ADR 0018 rule 4): the question of the same workspace this variant was '
  'written from; null once that question is deleted. Never in learn.v1 or any student projection.';

create function private.guard_variant_marks() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status = 'published' and not new.answer_key_confirmed then
    raise exception 'confirm the answer key before publishing this question'
      using errcode = '23514';
  end if;
  if tg_op = 'UPDATE'
     and new.variant_of is distinct from old.variant_of
     and new.variant_of is not null then
    raise exception 'the question a variant was written from cannot be changed'
      using errcode = '22023';
  end if;
  return new;
end
$$;

revoke all on function private.guard_variant_marks() from public, anon;

create trigger items_guard_variant_marks
  before insert or update of status, answer_key_confirmed, variant_of on public.items
  for each row execute function private.guard_variant_marks();

-- ---------------------------------------------------------------------------
-- Duplicate keeps both marks (decision 10)
-- ---------------------------------------------------------------------------

create or replace function public.duplicate_item(source_item uuid)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  created uuid := gen_random_uuid();
begin
  insert into public.items (
    id, bank_id, org_id, folder_id, type, cjmm_step, tags, version, status,
    content, answer_key, rationale, scoring, created_by, ai_drafted, answer_key_confirmed,
    variant_of)
  select
    created, i.bank_id, i.org_id, i.folder_id, i.type, i.cjmm_step, i.tags, 1, 'draft',
    jsonb_set(
      i.content || jsonb_build_object('id', created::text),
      '{stem}',
      jsonb_build_object(
        'kind', 'markdown',
        'value', btrim('(copy) ' || coalesce(i.content->'stem'->>'value', '')))),
    i.answer_key, i.rationale, i.scoring, (select auth.uid()), i.ai_drafted,
    i.answer_key_confirmed, i.variant_of
  from public.items i
  where i.id = source_item;
  if not found then
    raise exception 'that item does not exist' using errcode = '22023';
  end if;
  return created;
end;
$$;

revoke all on function public.duplicate_item(uuid) from public, anon;
grant execute on function public.duplicate_item(uuid) to authenticated;
