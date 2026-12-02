-- Run only in a disposable PostgreSQL database as a superuser, never production.
-- Exercises supabase/migrations/20261202120000_security_hardening.sql against
-- stand-in family tables built from supabase/SCHEMA_BASELINE.md, with Supabase's
-- default "grant all to anon, authenticated" privileges, and checks that one
-- household can never read or change another household's rows.
-- The core tables' live definitions are not version-controlled; these stand-ins
-- reproduce the documented columns and "auth.uid() = user_id" policies only.
\set ON_ERROR_STOP on

do $$
begin
  if not exists (select from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;
create schema auth;
grant usage on schema auth to anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;

-- Supabase's defaults for objects created in public.
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;

create table public.pc_accounts (user_id uuid primary key, created_at timestamptz not null default now());
create table public.pc_people (
  user_id uuid not null references public.pc_accounts(user_id) on delete cascade,
  person_id text not null check (char_length(person_id) <= 80),
  display_name text not null check (char_length(display_name) between 1 and 32),
  primary key (user_id, person_id)
);
create table public.pc_choices (
  user_id uuid not null,
  person_id text not null,
  template_id text not null check (char_length(template_id) <= 160),
  favorite boolean not null default false,
  final_pick boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (user_id, person_id, template_id),
  foreign key (user_id, person_id) references public.pc_people(user_id, person_id) on delete cascade
);
create table public.pc_profile_invites (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.pc_accounts(user_id) on delete cascade,
  person_id text not null,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  foreign key (owner_id, person_id) references public.pc_people(user_id, person_id) on delete cascade
);

alter table public.pc_accounts enable row level security;
alter table public.pc_people enable row level security;
alter table public.pc_choices enable row level security;
alter table public.pc_profile_invites enable row level security;
create policy accounts_owner on public.pc_accounts for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy people_owner on public.pc_people for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy choices_owner on public.pc_choices for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

insert into public.pc_accounts(user_id) values
  ('11111111-1111-4111-8111-111111111111'), ('22222222-2222-4222-8222-222222222222');
insert into public.pc_people values
  ('11111111-1111-4111-8111-111111111111', 'charlotte', 'Charlotte'),
  ('11111111-1111-4111-8111-111111111111', 'violet', 'Violet'),
  ('22222222-2222-4222-8222-222222222222', 'sam', 'Sam');
insert into public.pc_choices(user_id, person_id, template_id, favorite, final_pick) values
  ('11111111-1111-4111-8111-111111111111', 'charlotte', 'ccd5c6ea6de81bc1', true, false),
  ('22222222-2222-4222-8222-222222222222', 'sam', '732f385ed6484077', true, true);
insert into public.pc_profile_invites(owner_id, person_id, token_hash, expires_at, revoked_at) values
  ('11111111-1111-4111-8111-111111111111', 'charlotte', repeat('a', 64), now() + interval '7 days', null),
  ('11111111-1111-4111-8111-111111111111', 'charlotte', repeat('b', 64), now() + interval '7 days', now()),
  ('11111111-1111-4111-8111-111111111111', 'violet',    repeat('c', 64), now() - interval '1 day', null);

\ir ../supabase/migrations/20261106200416_builtin_originals.sql
\ir ../supabase/migrations/20261115013756_builtin_originals_tighten_grants.sql

create temporary table before_counts as
  select 'choices' as name, count(*) as n from public.pc_choices
  union all select 'invites', count(*) from public.pc_profile_invites
  union all select 'people', count(*) from public.pc_people;

\ir ../supabase/migrations/20261202120000_security_hardening.sql
-- Idempotent: applying it twice is harmless.
\ir ../supabase/migrations/20261202120000_security_hardening.sql

create function public.test_assert(ok boolean, message text) returns void
language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'Assertion failed: %', message; end if;
end $$;
create function public.test_expect_error(statement text, expected text) returns void
language plpgsql as $$
declare actual text;
begin
  begin
    execute statement;
  exception when others then
    actual := sqlstate;
  end;
  if actual is distinct from expected then
    raise exception 'Expected SQLSTATE %, got % for %', expected, coalesce(actual, 'success'), statement;
  end if;
end $$;
grant execute on function public.test_assert(boolean, text), public.test_expect_error(text, text) to anon, authenticated;

-- The migration changes privileges and an index only, never rows.
select public.test_assert(b.n = (case b.name
    when 'choices' then (select count(*) from public.pc_choices)
    when 'invites' then (select count(*) from public.pc_profile_invites)
    else (select count(*) from public.pc_people) end), 'row count unchanged: ' || b.name)
  from before_counts b;

-- Privileges on every family table.
select public.test_assert(not has_table_privilege(r, format('public.%I', c.relname), p),
                          format('%s has no %s on %s', r, p, c.relname))
  from pg_class c join pg_namespace n on n.oid = c.relnamespace,
       unnest(array['anon', 'authenticated']) r,
       unnest(array['TRUNCATE', 'REFERENCES', 'TRIGGER']) p
  where n.nspname = 'public' and c.relkind = 'r' and c.relname like 'pc\_%' escape '\';
select public.test_assert(not has_table_privilege('anon', format('public.%I', c.relname), p),
                          format('anon has no %s on %s', p, c.relname))
  from pg_class c join pg_namespace n on n.oid = c.relnamespace,
       unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE']) p
  where n.nspname = 'public' and c.relkind = 'r' and c.relname like 'pc\_%' escape '\';
select public.test_assert(has_table_privilege('authenticated', format('public.%I', t), p),
                          format('signed-in organizer keeps %s on %s', p, t))
  from unnest(array['pc_accounts', 'pc_people', 'pc_choices', 'pc_builtin_originals']) t,
       unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE']) p;
select public.test_assert(not has_table_privilege(r, 'public.pc_profile_invites', p),
                          format('%s has no %s on invitations', r, p))
  from unnest(array['anon', 'authenticated', 'public']) r,
       unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) p;
select public.test_assert(relrowsecurity, 'invitation RLS stays enabled')
  from pg_class where oid = 'public.pc_profile_invites'::regclass;
select public.test_assert(count(*) = 0, 'invitation table still has zero client policies')
  from pg_policies where schemaname = 'public' and tablename = 'pc_profile_invites';

-- At most one live link per person; revoked history and other people are unaffected.
select public.test_expect_error($sql$insert into public.pc_profile_invites(owner_id, person_id, token_hash, expires_at)
  values ('11111111-1111-4111-8111-111111111111', 'charlotte', repeat('d', 64), now() + interval '7 days')$sql$, '23505');
-- An expired-but-unrevoked link still counts: creating a link revokes it first.
select public.test_expect_error($sql$insert into public.pc_profile_invites(owner_id, person_id, token_hash, expires_at)
  values ('11111111-1111-4111-8111-111111111111', 'violet', repeat('d', 64), now() + interval '7 days')$sql$, '23505');
update public.pc_profile_invites set revoked_at = now()
  where owner_id = '11111111-1111-4111-8111-111111111111' and person_id = 'charlotte' and revoked_at is null;
insert into public.pc_profile_invites(owner_id, person_id, token_hash, expires_at)
  values ('11111111-1111-4111-8111-111111111111', 'charlotte', repeat('e', 64), now() + interval '14 days');
insert into public.pc_profile_invites(owner_id, person_id, token_hash, expires_at)
  values ('22222222-2222-4222-8222-222222222222', 'sam', repeat('f', 64), now() + interval '14 days');
select public.test_assert(count(*) = 2, 'revoked history is kept')
  from public.pc_profile_invites where person_id = 'charlotte' and revoked_at is not null;

-- Anonymous visitors: nothing at all.
set role anon;
select public.test_expect_error('select * from public.pc_choices', '42501');
select public.test_expect_error('select * from public.pc_people', '42501');
select public.test_expect_error('select * from public.pc_profile_invites', '42501');
select public.test_expect_error('truncate public.pc_choices', '42501');
reset role;

-- A signed-in organizer sees and changes only their own household.
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-4111-8111-111111111111';
select public.test_assert((select count(*) = 1 from public.pc_choices), 'organizer reads only their own choices');
select public.test_assert((select count(*) = 2 from public.pc_people), 'organizer reads only their own people');
select public.test_assert(not exists(select from public.pc_choices where user_id = '22222222-2222-4222-8222-222222222222'),
                          'other household is invisible');
select public.test_expect_error('select * from public.pc_profile_invites', '42501');
select public.test_expect_error('truncate public.pc_choices', '42501');
select public.test_expect_error('truncate public.pc_builtin_originals', '42501');
select public.test_expect_error($sql$insert into public.pc_choices(user_id, person_id, template_id, favorite)
  values ('22222222-2222-4222-8222-222222222222', 'sam', 'ccd5c6ea6de81bc1', true)$sql$, '42501');
with changed as (
  update public.pc_choices set final_pick = false where user_id = '22222222-2222-4222-8222-222222222222' returning 1
) select public.test_assert(count(*) = 0, 'cannot update another household') from changed;
with removed as (
  delete from public.pc_choices where user_id = '22222222-2222-4222-8222-222222222222' returning 1
) select public.test_assert(count(*) = 0, 'cannot delete another household') from removed;
select public.test_expect_error($sql$update public.pc_choices set user_id = '22222222-2222-4222-8222-222222222222'
  where person_id = 'charlotte'$sql$, '42501');
insert into public.pc_choices(user_id, person_id, template_id, favorite)
  values ('11111111-1111-4111-8111-111111111111', 'violet', 'ccd5c6ea6de81bc1', true);
select public.test_assert((select count(*) = 2 from public.pc_choices), 'organizer can still save choices');
reset request.jwt.claim.sub;
reset role;

select public.test_assert((select final_pick from public.pc_choices where user_id = '22222222-2222-4222-8222-222222222222'),
                          'other household is unchanged');
select 'Security hardening migration tests passed.' as result;
