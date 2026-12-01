-- "Drafted with AI" marks on questions (#622, ADR 0018 decisions 7 and 10).
--
-- What changes
-- ------------
--   public.items.ai_drafted          text[] not null default '{}'
--       The field paths of the item whose text a teacher accepted from an AI suggestion, for
--       example `rationale.general` or `rationale.perElement.<elementId>`. #623 (variants) will
--       add other paths (`stem`, `answerKey`, ...), so the check below is generic: at most 200
--       paths, each a letter followed by up to 199 letters, digits, `_`, `.` or `-`, and no nulls.
--       Every existing item reads '{}' (nothing was drafted before this migration).
--   public.item_versions.ai_drafted  text[] not null default '{}', the same check
--       The marks as they stood when that version was published, so the version history can show
--       "Drafted with AI".
--   private.ai_drafted_ok(text[])    immutable helper the two checks call (a check constraint
--       cannot hold a subquery). Executable by authenticated and service_role, because a check
--       runs as the caller that writes the row; not by public or anon.
--   public.duplicate_item(uuid), public.duplicate_case_study(uuid)
--       Restated from 20260919120600_duplicate_content.sql (no later migration redefined them)
--       with one change: the copied item(s) also copy `ai_drafted`, so a copy of marked text stays
--       marked (decision 10). Still security invoker with an empty search_path, executable by
--       authenticated and not by public or anon.
--
-- Author-only, never shown to students (decision 7)
-- ---------------------------------------------------
-- The marks are columns beside `content`, `answer_key` and `rationale`, not inside them, so the
-- item contract (ADR 0004) and learn.v1 do not change and no student projection reads them.
-- Checked before writing this: the only policy on public.items is "authors manage items"
-- (20260913000000_authoring_schema.sql: is_author() and the caller's org) plus the restrictive
-- "billing: ... needs access" write policies (20261103000000), and on public.item_versions only
-- "authors read versions" / "authors append versions" plus the billing insert gate. No later
-- migration grants a student select on either table, and no function returns `public.items`
-- rows, `i.*`, `items%rowtype` or `to_jsonb(i)`: every definer function that reads items for a
-- student (live sessions, assignments, practice, stats) names its columns, and none names
-- `ai_drafted`.
--
-- Backward compatible with the app deployed before it (docs/05 §7.1): that app never names the
-- columns, and every write it makes takes the '{}' default.

create function private.ai_drafted_ok(paths text[]) returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $$
  select paths is not null
     and coalesce(array_ndims(paths), 1) = 1
     and coalesce(array_length(paths, 1), 0) <= 200
     and array_position(paths, null) is null
     and not exists (
       select 1 from unnest(paths) as p
        where p !~ '^[A-Za-z][A-Za-z0-9_.-]{0,199}$'
     )
$$;
revoke all on function private.ai_drafted_ok(text[]) from public, anon;
-- Inserting or updating an item or a version evaluates the check below as the caller.
grant execute on function private.ai_drafted_ok(text[]) to authenticated, service_role;

comment on function private.ai_drafted_ok(text[]) is
  'Check for items.ai_drafted and item_versions.ai_drafted (#622): at most 200 field paths, each '
  'matching ^[A-Za-z][A-Za-z0-9_.-]{0,199}$, no nulls.';

alter table public.items
  add column ai_drafted text[] not null default '{}',
  add constraint items_ai_drafted_check check (private.ai_drafted_ok(ai_drafted));

comment on column public.items.ai_drafted is
  'Author-only: field paths whose text was drafted with AI (#622, ADR 0018), e.g. '
  'rationale.general. Never in learn.v1 or any student projection.';

alter table public.item_versions
  add column ai_drafted text[] not null default '{}',
  add constraint item_versions_ai_drafted_check check (private.ai_drafted_ok(ai_drafted));

comment on column public.item_versions.ai_drafted is
  'Author-only: the item''s Drafted with AI marks when this version was published (#622, '
  'ADR 0018). Never in learn.v1 or any student projection.';

-- ---------------------------------------------------------------------------
-- Duplicate keeps the marks (decision 10)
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
    content, answer_key, rationale, scoring, created_by, ai_drafted)
  select
    created, i.bank_id, i.org_id, i.folder_id, i.type, i.cjmm_step, i.tags, 1, 'draft',
    jsonb_set(
      i.content || jsonb_build_object('id', created::text),
      '{stem}',
      jsonb_build_object(
        'kind', 'markdown',
        'value', btrim('(copy) ' || coalesce(i.content->'stem'->>'value', '')))),
    i.answer_key, i.rationale, i.scoring, (select auth.uid()), i.ai_drafted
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

-- One call copies the case study and every step it has, so either the whole copy lands or none of
-- it does. Each step becomes a new item pinned to its position; the original keeps its own items.
create or replace function public.duplicate_case_study(source_case_study uuid)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  source public.case_studies%rowtype;
  case_id uuid;
  step record;
  created uuid;
begin
  -- The case study, then its steps in position order (the lock order of reorder_case_study_steps and
  -- place_case_study_step), are locked before anything is copied, so no save, reorder or placement
  -- can land in between and leave the copy half old and half new.
  select cs.* into source from public.case_studies cs where cs.id = source_case_study for share;
  if not found then
    raise exception 'that case study does not exist' using errcode = '22023';
  end if;
  perform 1 from public.case_study_items
    where case_study_id = source_case_study
    order by position
    for share;

  -- A title is at most 200 characters; the longest keeps room for the marker.
  insert into public.case_studies (bank_id, org_id, folder_id, title, ehr, tags, status, created_by)
  values (
    source.bank_id, source.org_id, source.folder_id, left(source.title, 193) || ' (copy)',
    source.ehr, source.tags, 'draft', (select auth.uid()))
  returning id into case_id;

  for step in
    select csi.position, i.folder_id, i.type, i.tags, i.content, i.answer_key, i.rationale,
           i.scoring, i.ai_drafted
      from public.case_study_items csi
      join public.items i on i.id = csi.item_id
     where csi.case_study_id = source_case_study
     order by csi.position
  loop
    created := gen_random_uuid();
    insert into public.items (
      id, bank_id, org_id, folder_id, type, cjmm_step, tags, version, status,
      content, answer_key, rationale, scoring, created_by, ai_drafted)
    values (
      created, source.bank_id, source.org_id, step.folder_id, step.type, step.position, step.tags,
      1, 'draft', step.content || jsonb_build_object('id', created::text),
      step.answer_key, step.rationale, step.scoring, (select auth.uid()), step.ai_drafted);
    insert into public.case_study_items (case_study_id, org_id, bank_id, position, item_id)
    values (case_id, source.org_id, source.bank_id, step.position, created);
  end loop;

  return case_id;
end;
$$;

revoke all on function public.duplicate_case_study(uuid) from public, anon;
grant execute on function public.duplicate_case_study(uuid) to authenticated;
