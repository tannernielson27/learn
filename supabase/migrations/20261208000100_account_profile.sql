-- School, program and time zone on the profile (#703, S19 Account control).
--
-- A teacher may say which school they teach for, what kind of nursing program it is (ADN, BSN,
-- PN or other) and roughly how many students they teach, in bands. Everyone, students too, may
-- set their own time zone. Every field is optional, so every column is nullable and starts null.
-- `profile_prompted_at` records that a new teacher was asked once, saved or skipped, so the
-- question is never asked again on any device.
--
-- Columns on `profiles`, not a 1:1 table: the row, its RLS ("users read their own profile",
-- "users rename themselves") and the pattern of a column grant per writable column are already
-- here, and `display_name` is written the same way. The school fields are teacher-only in the app
-- (the server action refuses them for anyone else); in the database they are only a person's own
-- words on their own row, which nobody else can read.
--
-- Safe to replay: `add column if not exists`, each check dropped `if exists` and added again, and
-- a grant, which is idempotent.

alter table public.profiles
  add column if not exists school_name text,
  add column if not exists program_type text,
  add column if not exists student_count text,
  add column if not exists time_zone text,
  add column if not exists profile_prompted_at timestamptz;

-- Stored trimmed and never empty: the app sends null for a blank field. Counted in characters,
-- as the app counts them.
alter table public.profiles drop constraint if exists profiles_school_name_valid;
alter table public.profiles
  add constraint profiles_school_name_valid check (
    school_name is null
    or (char_length(school_name) between 1 and 120 and school_name = btrim(school_name))
  );

alter table public.profiles drop constraint if exists profiles_program_type_valid;
alter table public.profiles
  add constraint profiles_program_type_valid check (
    program_type is null or program_type in ('adn', 'bsn', 'pn', 'other')
  );

-- Rough bands, never a number: under 25, 25 to 100, 100 to 250, over 250.
alter table public.profiles drop constraint if exists profiles_student_count_valid;
alter table public.profiles
  add constraint profiles_student_count_valid check (
    student_count is null or student_count in ('under_25', '25_to_100', '100_to_250', 'over_250')
  );

-- An IANA name Postgres knows, the same rule as `classes.time_zone`
-- (`private.is_time_zone`, 20260925020000_class_timezone_and_removed.sql), and never long.
alter table public.profiles drop constraint if exists profiles_time_zone_valid;
alter table public.profiles
  add constraint profiles_time_zone_valid check (
    time_zone is null or (char_length(time_zone) <= 64 and private.is_time_zone(time_zone))
  );

-- `authenticated` held UPDATE on `display_name` only (20260913000000_authoring_schema.sql). These
-- join it; RLS ("users rename themselves": `id = auth.uid()`) keeps every write to the caller's
-- own row. Role, org and `onboarded_at` stay shut. `anon` gets nothing.
grant update (school_name, program_type, student_count, time_zone, profile_prompted_at)
  on public.profiles to authenticated;
