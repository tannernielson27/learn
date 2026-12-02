-- "Drafted with AI" marks (#622, ADR 0018 decisions 7 and 10).
--
-- What is held here:
--   1. Structure: `items.ai_drafted` and `item_versions.ai_drafted` are text[], required, and
--      read '{}' when a row is written without them; the check's helper is executable by
--      authenticated (a check runs as the writer) and not by anon.
--   2. Author-only: an author of the workspace reads and updates the marks; an author of another
--      workspace sees no row and changes nothing; a student of the same workspace sees no item.
--   3. The check: a bad path, a null entry and more than 200 entries are refused; 200 are kept.
--   4. Versions: a version is written with the marks as they stood, under the same check.
--   5. Duplicate keeps the marks: duplicate_item and duplicate_case_study copy them.
--
-- Runs with `pnpm test:db`. Fixture ids of its own (...622xxx); the closing rollback removes them.
begin;
create extension if not exists pgtap with schema extensions;
select plan(29);

-- ---------------------------------------------------------------------------
-- Fixtures, as the superuser
-- ---------------------------------------------------------------------------

insert into auth.users (id, email, aud, role)
values
  ('00000000-0000-0000-0000-000000622aaa', 'drafted-a@example.test', 'authenticated',
   'authenticated'),
  ('00000000-0000-0000-0000-000000622bbb', 'drafted-b@example.test', 'authenticated',
   'authenticated'),
  ('00000000-0000-0000-0000-000000622ccc', 'drafted-s@example.test', 'authenticated',
   'authenticated');

-- A is an instructor in the seeded org, S a student in the same org, B an instructor in a second
-- org.
update public.profiles
  set org_id = (select id from public.orgs order by created_at, id limit 1), role = 'instructor'
  where id = '00000000-0000-0000-0000-000000622aaa';
update public.profiles
  set org_id = (select id from public.orgs order by created_at, id limit 1), role = 'student'
  where id = '00000000-0000-0000-0000-000000622ccc';
insert into public.orgs (id, name) values ('00000000-0000-0000-0000-000000622f02', 'Other drafted');
update public.profiles set org_id = '00000000-0000-0000-0000-000000622f02', role = 'instructor'
  where id = '00000000-0000-0000-0000-000000622bbb';

insert into public.item_banks (id, org_id, name)
  select '00000000-0000-0000-0000-000000622b01', org_id, 'Drafted bank'
  from public.profiles where id = '00000000-0000-0000-0000-000000622aaa';

-- An item whose general rationale was drafted with AI.
insert into public.items (
  id, bank_id, org_id, type, cjmm_step, version, status, content, answer_key, rationale, scoring,
  ai_drafted)
select
  '00000000-0000-0000-0000-000000622e01', b.id, b.org_id, 'multiple_choice', 2, 1, 'draft',
  jsonb_build_object(
    'id', '00000000-0000-0000-0000-000000622e01',
    'stem', jsonb_build_object('kind', 'markdown', 'value', 'Which comes first?'),
    'options', jsonb_build_array(jsonb_build_object('id', 'a', 'label', 'Airway'))),
  jsonb_build_object('correctOptionId', 'a'),
  jsonb_build_object('general', jsonb_build_object('kind', 'markdown', 'value', 'Airway first.')),
  jsonb_build_object('model', 'zero_one', 'maxPoints', 1),
  '{rationale.general}'
from public.item_banks b where b.id = '00000000-0000-0000-0000-000000622b01';

-- An item written without marks, as every write before this migration was.
insert into public.items (
  id, bank_id, org_id, type, version, status, content, answer_key, scoring)
select
  '00000000-0000-0000-0000-000000622e02', b.id, b.org_id, 'multiple_choice', 1, 'draft',
  jsonb_build_object(
    'id', '00000000-0000-0000-0000-000000622e02',
    'stem', jsonb_build_object('kind', 'markdown', 'value', 'Unmarked')),
  jsonb_build_object('correctOptionId', 'a'),
  jsonb_build_object('model', 'zero_one', 'maxPoints', 1)
from public.item_banks b where b.id = '00000000-0000-0000-0000-000000622b01';

-- A case study with two steps: step 1 marked per element, step 2 unmarked.
insert into public.case_studies (id, bank_id, org_id, title, ehr)
select '00000000-0000-0000-0000-000000622c01', b.id, b.org_id, 'Sepsis', '{}'::jsonb
from public.item_banks b where b.id = '00000000-0000-0000-0000-000000622b01';

insert into public.items (
  id, bank_id, org_id, type, cjmm_step, version, status, content, answer_key, scoring, ai_drafted)
select
  ('00000000-0000-0000-0000-000000622e1' || n)::uuid, b.id, b.org_id, 'multiple_choice', n, 1,
  'draft',
  jsonb_build_object(
    'id', '00000000-0000-0000-0000-000000622e1' || n,
    'stem', jsonb_build_object('kind', 'markdown', 'value', 'Step ' || n)),
  jsonb_build_object('correctOptionId', 'a'),
  jsonb_build_object('model', 'zero_one', 'maxPoints', 1),
  case n when 1 then '{rationale.perElement.a,rationale.perElement.b}'::text[] else '{}' end
from public.item_banks b, generate_series(1, 2) as n
where b.id = '00000000-0000-0000-0000-000000622b01';

insert into public.case_study_items (case_study_id, org_id, bank_id, position, item_id)
select cs.id, cs.org_id, cs.bank_id, n, ('00000000-0000-0000-0000-000000622e1' || n)::uuid
from public.case_studies cs, generate_series(1, 2) as n
where cs.id = '00000000-0000-0000-0000-000000622c01';

create temporary table drafted_ids (kind text primary key, id uuid);
grant select, insert on drafted_ids to authenticated;

-- ---------------------------------------------------------------------------
-- 1. Structure
-- ---------------------------------------------------------------------------

select col_type_is('public', 'items', 'ai_drafted', 'text[]', 'items.ai_drafted is text[]');
select col_not_null('public', 'items', 'ai_drafted', 'items.ai_drafted is required');
select is(
  (select column_default from information_schema.columns
    where table_schema = 'public' and table_name = 'items' and column_name = 'ai_drafted'),
  '''{}''::text[]',
  'items.ai_drafted defaults to no marks'
);
select col_type_is('public', 'item_versions', 'ai_drafted', 'text[]',
  'item_versions.ai_drafted is text[]');
select col_not_null('public', 'item_versions', 'ai_drafted',
  'item_versions.ai_drafted is required');
select is(
  (select column_default from information_schema.columns
    where table_schema = 'public' and table_name = 'item_versions'
      and column_name = 'ai_drafted'),
  '''{}''::text[]',
  'item_versions.ai_drafted defaults to no marks'
);
select is(
  (select ai_drafted from public.items where id = '00000000-0000-0000-0000-000000622e02'),
  '{}'::text[],
  'an item written without marks reads none'
);
select ok(
  has_function_privilege('authenticated', 'private.ai_drafted_ok(text[])', 'execute')
  and not has_function_privilege('anon', 'private.ai_drafted_ok(text[])', 'execute'),
  'the check''s helper runs for authenticated writers and not for anon'
);

-- ---------------------------------------------------------------------------
-- 2-5. As A: author in the item's org
-- ---------------------------------------------------------------------------

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000622aaa","role":"authenticated"}', true);

select is(
  (select ai_drafted from public.items where id = '00000000-0000-0000-0000-000000622e01'),
  '{rationale.general}'::text[],
  'A reads the marks on an item in their workspace'
);

select lives_ok(
  $$ update public.items
        set ai_drafted = '{rationale.general,rationale.perElement.a,stem}'
      where id = '00000000-0000-0000-0000-000000622e01' $$,
  'A can update the marks'
);

select is(
  (select ai_drafted from public.items where id = '00000000-0000-0000-0000-000000622e01'),
  '{rationale.general,rationale.perElement.a,stem}'::text[],
  'the update is kept'
);

select throws_ok(
  $$ update public.items set ai_drafted = '{"rationale general"}'
      where id = '00000000-0000-0000-0000-000000622e01' $$,
  '23514', null,
  'a path with a space is refused'
);

select throws_ok(
  $$ update public.items set ai_drafted = '{1stem}'
      where id = '00000000-0000-0000-0000-000000622e01' $$,
  '23514', null,
  'a path that does not start with a letter is refused'
);

select throws_ok(
  $$ update public.items set ai_drafted = array['stem', null]::text[]
      where id = '00000000-0000-0000-0000-000000622e01' $$,
  '23514', null,
  'a null entry is refused'
);

select throws_ok(
  $$ update public.items set ai_drafted = (select array_agg('p' || n) from generate_series(1, 201) n)
      where id = '00000000-0000-0000-0000-000000622e01' $$,
  '23514', null,
  'more than 200 entries are refused'
);

select lives_ok(
  $$ update public.items set ai_drafted = (select array_agg('p' || n) from generate_series(1, 200) n)
      where id = '00000000-0000-0000-0000-000000622e02' $$,
  '200 entries are kept'
);

select lives_ok(
  $$ insert into public.item_versions (item_id, version, org_id, snapshot, ai_drafted)
     select id, 1, org_id, '{}'::jsonb, ai_drafted from public.items
      where id = '00000000-0000-0000-0000-000000622e01' $$,
  'A can publish a version with the marks as they stand'
);

select is(
  (select ai_drafted from public.item_versions
    where item_id = '00000000-0000-0000-0000-000000622e01' and version = 1),
  '{rationale.general,rationale.perElement.a,stem}'::text[],
  'the version keeps the marks'
);

select throws_ok(
  $$ insert into public.item_versions (item_id, version, org_id, snapshot, ai_drafted)
     select id, 2, org_id, '{}'::jsonb, '{"bad path"}' from public.items
      where id = '00000000-0000-0000-0000-000000622e01' $$,
  '23514', null,
  'a version with a bad path is refused'
);

select lives_ok(
  $$ insert into drafted_ids
     values ('item', public.duplicate_item('00000000-0000-0000-0000-000000622e01')) $$,
  'A can duplicate the marked item'
);

select is(
  (select ai_drafted from public.items where id = (select id from drafted_ids where kind = 'item')),
  '{rationale.general,rationale.perElement.a,stem}'::text[],
  'duplicate_item copies the marks'
);

select lives_ok(
  $$ insert into drafted_ids
     values ('case', public.duplicate_case_study('00000000-0000-0000-0000-000000622c01')) $$,
  'A can duplicate the case study'
);

select results_eq(
  $$ select csi.position::int, i.ai_drafted
       from public.case_study_items csi
       join public.items i on i.id = csi.item_id
      where csi.case_study_id = (select id from drafted_ids where kind = 'case')
      order by csi.position $$,
  $$ values (1, '{rationale.perElement.a,rationale.perElement.b}'::text[]), (2, '{}'::text[]) $$,
  'duplicate_case_study copies each step''s marks'
);

-- ---------------------------------------------------------------------------
-- As S: a student in the same org
-- ---------------------------------------------------------------------------

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000622ccc","role":"authenticated"}', true);

select is(
  (select count(*)::int from public.items where bank_id = '00000000-0000-0000-0000-000000622b01'),
  0,
  'a student sees no item row, so no marks'
);

select is(
  (select count(*)::int from public.item_versions
    where item_id = '00000000-0000-0000-0000-000000622e01'),
  0,
  'a student sees no version row, so no marks'
);

-- ---------------------------------------------------------------------------
-- As B: author in another org
-- ---------------------------------------------------------------------------

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000622bbb","role":"authenticated"}', true);

select is(
  (select count(*)::int from public.items where id = '00000000-0000-0000-0000-000000622e01'),
  0,
  'B sees no item row in another workspace'
);

select lives_ok(
  $$ update public.items set ai_drafted = '{}'
      where id = '00000000-0000-0000-0000-000000622e01' $$,
  'B clearing the marks in another workspace matches no rows'
);

-- ---------------------------------------------------------------------------
-- Back as the superuser
-- ---------------------------------------------------------------------------

reset role;

select is(
  (select ai_drafted from public.items where id = '00000000-0000-0000-0000-000000622e01'),
  '{rationale.general,rationale.perElement.a,stem}'::text[],
  'B''s update touched nothing: the marks are as A left them'
);

select is(
  (select ai_drafted from public.items where id = '00000000-0000-0000-0000-000000622e11'),
  '{rationale.perElement.a,rationale.perElement.b}'::text[],
  'the original step keeps its marks'
);

select * from finish();
rollback;
