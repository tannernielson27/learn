-- Write a variant (#623, ADR 0018 rule 3 and decisions 7, 10 and 11).
--
-- What is held here:
--   1. Structure: `items.answer_key_confirmed` is boolean, required, true by default (every item
--      not written as a variant); `items.variant_of` is a nullable uuid with a composite foreign
--      key to the same workspace's items and an index.
--   2. Unconfirmed never publishes: an update to published, an insert as published, and a write by
--      service_role are all refused while the key is not confirmed; once confirmed, it publishes.
--   3. The source: a question of another workspace, the variant itself, or a change of source are
--      refused; deleting the source keeps the variant and clears the link.
--   4. Author-only: an author of the workspace reads and writes the columns; an author of another
--      workspace sees no row and changes nothing; a student of the same workspace sees no item.
--   5. Duplicate keeps both marks: a copy of an unconfirmed variant is unconfirmed, from the same
--      source.
--   6. Live sessions and assignments take published questions only: the run set of a quiz holding
--      an unconfirmed variant leaves it out.
--
-- Runs with `pnpm test:db`. Fixture ids of its own (...623xxx); the closing rollback removes them.
begin;
create extension if not exists pgtap with schema extensions;
select plan(31);

-- ---------------------------------------------------------------------------
-- Fixtures, as the superuser
-- ---------------------------------------------------------------------------

insert into auth.users (id, email, aud, role)
values
  ('00000000-0000-0000-0000-000000623aaa', 'variant-a@example.test', 'authenticated',
   'authenticated'),
  ('00000000-0000-0000-0000-000000623bbb', 'variant-b@example.test', 'authenticated',
   'authenticated'),
  ('00000000-0000-0000-0000-000000623ccc', 'variant-s@example.test', 'authenticated',
   'authenticated');

-- A is an instructor in the seeded org, S a student in the same org, B an instructor in a second
-- org with a bank and a question of its own.
update public.profiles
  set org_id = (select id from public.orgs order by created_at, id limit 1), role = 'instructor'
  where id = '00000000-0000-0000-0000-000000623aaa';
update public.profiles
  set org_id = (select id from public.orgs order by created_at, id limit 1), role = 'student'
  where id = '00000000-0000-0000-0000-000000623ccc';
insert into public.orgs (id, name) values ('00000000-0000-0000-0000-000000623f02', 'Other variants');
update public.profiles set org_id = '00000000-0000-0000-0000-000000623f02', role = 'instructor'
  where id = '00000000-0000-0000-0000-000000623bbb';

insert into public.item_banks (id, org_id, name)
  select '00000000-0000-0000-0000-000000623b01', org_id, 'Variant bank'
  from public.profiles where id = '00000000-0000-0000-0000-000000623aaa';
insert into public.item_banks (id, org_id, name)
  values ('00000000-0000-0000-0000-000000623b02', '00000000-0000-0000-0000-000000623f02',
          'Other bank');

-- The source: a published question, written as every item before this migration was.
insert into public.items (
  id, bank_id, org_id, type, cjmm_step, version, status, content, answer_key, rationale, scoring)
select
  '00000000-0000-0000-0000-000000623e01', b.id, b.org_id, 'multiple_choice', 2, 1, 'published',
  jsonb_build_object(
    'id', '00000000-0000-0000-0000-000000623e01',
    'stem', jsonb_build_object('kind', 'markdown', 'value', 'Which comes first?'),
    'options', jsonb_build_array(jsonb_build_object('id', 'a', 'label', 'Airway'))),
  jsonb_build_object('correctOptionId', 'a'),
  jsonb_build_object('general', jsonb_build_object('kind', 'markdown', 'value', 'Airway first.')),
  jsonb_build_object('model', 'zero_one', 'maxPoints', 1)
from public.item_banks b where b.id = '00000000-0000-0000-0000-000000623b01';

-- A question in B's workspace.
insert into public.items (id, bank_id, org_id, type, version, status, content, answer_key, scoring)
values (
  '00000000-0000-0000-0000-000000623e09', '00000000-0000-0000-0000-000000623b02',
  '00000000-0000-0000-0000-000000623f02', 'multiple_choice', 1, 'published',
  jsonb_build_object('id', '00000000-0000-0000-0000-000000623e09',
    'stem', jsonb_build_object('kind', 'markdown', 'value', 'Elsewhere')),
  jsonb_build_object('correctOptionId', 'a'),
  jsonb_build_object('model', 'zero_one', 'maxPoints', 1));

create temporary table variant_ids (kind text primary key, id uuid);
grant select, insert on variant_ids to authenticated;

-- ---------------------------------------------------------------------------
-- 1. Structure
-- ---------------------------------------------------------------------------

select col_type_is('public', 'items', 'answer_key_confirmed', 'boolean',
  'items.answer_key_confirmed is boolean');
select col_not_null('public', 'items', 'answer_key_confirmed',
  'items.answer_key_confirmed is required');
select col_default_is('public', 'items', 'answer_key_confirmed', 'true',
  'items.answer_key_confirmed defaults to confirmed');
select col_type_is('public', 'items', 'variant_of', 'uuid', 'items.variant_of is a uuid');
select col_is_null('public', 'items', 'variant_of', 'items.variant_of is optional');
select fk_ok('public', 'items', array['variant_of', 'org_id'], 'public', 'items',
  array['id', 'org_id'], 'a variant''s source is a question of the same workspace');
select has_index('public', 'items', 'items_variant_of_org_idx', array['variant_of', 'org_id'],
  'variants are indexed by their source');
select is(
  (select (answer_key_confirmed, variant_of)::text from public.items
    where id = '00000000-0000-0000-0000-000000623e01'),
  '(t,)',
  'an item written without the columns is confirmed and is no variant'
);

-- ---------------------------------------------------------------------------
-- 2-5. As A: author in the item's org
-- ---------------------------------------------------------------------------

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000623aaa","role":"authenticated"}', true);

select lives_ok(
  $$ insert into public.items (
       id, bank_id, org_id, type, cjmm_step, version, status, content, answer_key, rationale,
       scoring, ai_drafted, answer_key_confirmed, variant_of)
     select '00000000-0000-0000-0000-000000623e02', i.bank_id, i.org_id, i.type, i.cjmm_step, 1,
       'draft',
       jsonb_build_object('id', '00000000-0000-0000-0000-000000623e02',
         'stem', jsonb_build_object('kind', 'markdown', 'value', 'Which comes next?'),
         'options', jsonb_build_array(jsonb_build_object('id', 'a', 'label', 'Breathing'))),
       i.answer_key, i.rationale, i.scoring, '{stem,answerKey,rationale.general}', false, i.id
       from public.items i where i.id = '00000000-0000-0000-0000-000000623e01' $$,
  'A writes a variant as an unconfirmed draft linked to its source'
);

select is(
  (select (answer_key_confirmed, variant_of)::text from public.items
    where id = '00000000-0000-0000-0000-000000623e02'),
  '(f,00000000-0000-0000-0000-000000623e01)',
  'A reads the variant''s marks'
);

select throws_ok(
  $$ update public.items set status = 'published'
      where id = '00000000-0000-0000-0000-000000623e02' $$,
  '23514', null,
  'publishing an unconfirmed variant is refused'
);

select throws_ok(
  $$ insert into public.items (
       bank_id, org_id, type, status, content, answer_key, scoring, answer_key_confirmed)
     select bank_id, org_id, type, 'published', content, answer_key, scoring, false
       from public.items where id = '00000000-0000-0000-0000-000000623e01' $$,
  '23514', null,
  'writing an unconfirmed question as published is refused'
);

select throws_ok(
  $$ insert into public.items (bank_id, org_id, type, content, answer_key, scoring, variant_of)
     select bank_id, org_id, type, content, answer_key, scoring,
            '00000000-0000-0000-0000-000000623e09'
       from public.items where id = '00000000-0000-0000-0000-000000623e01' $$,
  '23503', null,
  'a source in another workspace is refused'
);

select throws_ok(
  $$ insert into public.items (
       id, bank_id, org_id, type, content, answer_key, scoring, variant_of)
     select '00000000-0000-0000-0000-000000623e03', bank_id, org_id, type, content, answer_key,
            scoring, '00000000-0000-0000-0000-000000623e03'
       from public.items where id = '00000000-0000-0000-0000-000000623e01' $$,
  '23514', null,
  'a question is not a variant of itself'
);

select throws_ok(
  $$ update public.items set variant_of = '00000000-0000-0000-0000-000000623e02'
      where id = '00000000-0000-0000-0000-000000623e01' $$,
  '22023', null,
  'the source of a question cannot be set or changed after it is written'
);

select lives_ok(
  $$ update public.items set content = content || '{"note":"edited"}'::jsonb, status = 'draft'
      where id = '00000000-0000-0000-0000-000000623e02' $$,
  'saving the variant as a draft is allowed'
);

select is(
  (select answer_key_confirmed from public.items
    where id = '00000000-0000-0000-0000-000000623e02'),
  false,
  'saving leaves the key unconfirmed'
);

select lives_ok(
  $$ insert into variant_ids
     values ('copy', public.duplicate_item('00000000-0000-0000-0000-000000623e02')) $$,
  'A can duplicate the unconfirmed variant'
);

select is(
  (select (answer_key_confirmed, variant_of, ai_drafted)::text from public.items
    where id = (select id from variant_ids where kind = 'copy')),
  '(f,00000000-0000-0000-0000-000000623e01,"{stem,answerKey,rationale.general}")',
  'duplicate_item keeps both marks: the copy is unconfirmed, from the same source, still drafted'
);

select throws_ok(
  $$ update public.items set status = 'published'
      where id = (select id from variant_ids where kind = 'copy') $$,
  '23514', null,
  'the unconfirmed copy cannot be published either'
);

-- ---------------------------------------------------------------------------
-- 6. Live sessions and assignments take published questions only
-- ---------------------------------------------------------------------------

select is(
  (select private.quiz_run_set('00000000-0000-0000-0000-000000623b01',
     (select org_id from public.item_banks where id = '00000000-0000-0000-0000-000000623b01'))),
  '["00000000-0000-0000-0000-000000623e01"]'::jsonb,
  'a quiz''s run set holds the published source and never the unconfirmed variant'
);

-- ---------------------------------------------------------------------------
-- As S: a student in the same org
-- ---------------------------------------------------------------------------

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000623ccc","role":"authenticated"}', true);

select is(
  (select count(*)::int from public.items where bank_id = '00000000-0000-0000-0000-000000623b01'),
  0,
  'a student sees no item row, so no marks'
);

select lives_ok(
  $$ update public.items set answer_key_confirmed = true
      where id = '00000000-0000-0000-0000-000000623e02' $$,
  'a student confirming a key matches no rows'
);

-- ---------------------------------------------------------------------------
-- As B: author in another org
-- ---------------------------------------------------------------------------

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000623bbb","role":"authenticated"}', true);

select is(
  (select count(*)::int from public.items where id = '00000000-0000-0000-0000-000000623e02'),
  0,
  'B sees no variant in another workspace'
);

select lives_ok(
  $$ update public.items set answer_key_confirmed = true
      where id = '00000000-0000-0000-0000-000000623e02' $$,
  'B confirming a key in another workspace matches no rows'
);

-- ---------------------------------------------------------------------------
-- As service_role: no role publishes an unconfirmed key
-- ---------------------------------------------------------------------------

reset role;
set local role service_role;

select throws_ok(
  $$ update public.items set status = 'published'
      where id = '00000000-0000-0000-0000-000000623e02' $$,
  '23514', null,
  'service_role cannot publish an unconfirmed variant either'
);

-- ---------------------------------------------------------------------------
-- Back as A: confirm, then publish
-- ---------------------------------------------------------------------------

reset role;

select is(
  (select answer_key_confirmed from public.items
    where id = '00000000-0000-0000-0000-000000623e02'),
  false,
  'the student''s and B''s updates touched nothing: the key is still unconfirmed'
);

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000623aaa","role":"authenticated"}', true);

select lives_ok(
  $$ update public.items set answer_key_confirmed = true
      where id = '00000000-0000-0000-0000-000000623e02' $$,
  'A confirms the key'
);

select lives_ok(
  $$ update public.items set status = 'published'
      where id = '00000000-0000-0000-0000-000000623e02' $$,
  'once confirmed, the variant publishes'
);

select is(
  (select status::text from public.items where id = '00000000-0000-0000-0000-000000623e02'),
  'published',
  'the variant is published'
);

-- ---------------------------------------------------------------------------
-- The source goes; the variant stays
-- ---------------------------------------------------------------------------

reset role;

delete from public.items where id = '00000000-0000-0000-0000-000000623e01';

select is(
  (select (variant_of is null, org_id is not null)::text from public.items
    where id = '00000000-0000-0000-0000-000000623e02'),
  '(t,t)',
  'deleting the source clears the variant''s link and keeps its workspace'
);

select * from finish();
rollback;
