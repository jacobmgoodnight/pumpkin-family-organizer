-- Run only in a disposable PostgreSQL database as a superuser, never production.
-- Rebuilds the family schema the way production got it: supabase/schema/baseline.sql
-- (captured from the live catalog) and then every migration in version order,
-- under Supabase's default "grant all to anon, authenticated" privileges. Then
-- checks that the result matches the live grants and policies exactly and that
-- one household can never read or change another household's rows.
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
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
create publication supabase_realtime;
-- Supabase's defaults for objects created in public.
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;

\ir ../supabase/schema/baseline.sql
\ir ../supabase/migrations/20261104180736_add_family_search_feedback.sql
\ir ../supabase/migrations/20261106200416_builtin_originals.sql
\ir ../supabase/migrations/20261115013756_builtin_originals_tighten_grants.sql
\ir ../supabase/migrations/20261202141157_security_hardening.sql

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

-- 1. Every migration is safe to apply again (the hardening one is meant to be).
\ir ../supabase/migrations/20261202141157_security_hardening.sql

-- 2. The rebuilt schema has exactly the live client grants (December 3, 2026 audit).
create temporary table expected_grants(table_name text, grantee text, privileges text);
insert into expected_grants values
  ('pc_accounts', 'authenticated', 'INSERT,SELECT,UPDATE'),
  ('pc_builtin_originals', 'authenticated', 'DELETE,INSERT,SELECT,UPDATE'),
  ('pc_choices', 'authenticated', 'DELETE,INSERT,SELECT,UPDATE'),
  ('pc_imports', 'authenticated', 'DELETE,INSERT,SELECT,UPDATE'),
  ('pc_people', 'authenticated', 'DELETE,INSERT,SELECT,UPDATE'),
  ('pc_search_feedback', 'authenticated', 'DELETE,SELECT'),
  ('pc_search_logs', 'authenticated', 'INSERT,SELECT'),
  ('pc_search_overrides', 'authenticated', 'DELETE,INSERT,SELECT,UPDATE'),
  ('pc_web_ideas', 'authenticated', 'DELETE,INSERT,SELECT,UPDATE');
create temporary table actual_grants as
  select table_name::text, grantee::text, string_agg(privilege_type, ',' order by privilege_type) as privileges
  from information_schema.role_table_grants
  where table_schema = 'public' and table_name like 'pc\_%' and grantee in ('anon', 'authenticated', 'PUBLIC')
  group by 1, 2;
select public.test_assert(false, format('grant mismatch: %s %s expected %s, got %s', coalesce(e.table_name, a.table_name),
         coalesce(e.grantee, a.grantee), coalesce(e.privileges, 'none'), coalesce(a.privileges, 'none')))
  from expected_grants e full join actual_grants a using (table_name, grantee)
  where e.privileges is distinct from a.privileges;

select public.test_assert(relrowsecurity, 'RLS enabled on ' || relname)
  from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and relname like 'pc\_%';
select public.test_assert(count(*) = 10, 'ten family tables') from pg_class
  where relnamespace = 'public'::regnamespace and relkind = 'r' and relname like 'pc\_%';

-- 3. The same 31 owner-scoped policies as live; none on the invitation table.
select public.test_assert(count(*) = 31, 'policy count matches live (' || count(*) || ')')
  from pg_policies where schemaname = 'public' and tablename like 'pc\_%';
select public.test_assert(roles = '{authenticated}' and coalesce(qual, '') || coalesce(with_check, '') ~ 'auth\.uid\(\)',
                          'policy is for signed-in owners only: ' || tablename || '.' || policyname)
  from pg_policies where schemaname = 'public' and tablename like 'pc\_%';
select public.test_assert(count(*) = 0, 'invitation table has zero client policies')
  from pg_policies where schemaname = 'public' and tablename = 'pc_profile_invites';
select public.test_assert(count(*) = 4, 'realtime publishes choices, imports, ideas and people')
  from pg_publication_tables where pubname = 'supabase_realtime' and tablename in ('pc_choices', 'pc_imports', 'pc_web_ideas', 'pc_people');

-- Two households with one of everything.
insert into auth.users values ('11111111-1111-4111-8111-111111111111'), ('22222222-2222-4222-8222-222222222222');
insert into public.pc_accounts(user_id) values ('11111111-1111-4111-8111-111111111111'), ('22222222-2222-4222-8222-222222222222');
insert into public.pc_people values
  ('11111111-1111-4111-8111-111111111111', 'charlotte', 'Charlotte'),
  ('11111111-1111-4111-8111-111111111111', 'violet', 'Violet'),
  ('22222222-2222-4222-8222-222222222222', 'sam', 'Sam');
insert into public.pc_choices(user_id, person_id, template_id, favorite, final_pick) values
  ('11111111-1111-4111-8111-111111111111', 'charlotte', 'ccd5c6ea6de81bc1', true, false),
  ('22222222-2222-4222-8222-222222222222', 'sam', '732f385ed6484077', true, true);
insert into public.pc_imports(id, user_id, name, thumbnail_path) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '11111111-1111-4111-8111-111111111111', 'Ours', '11111111-1111-4111-8111-111111111111/imports/a.png'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', '22222222-2222-4222-8222-222222222222', 'Theirs', '22222222-2222-4222-8222-222222222222/imports/b.png');
insert into public.pc_web_ideas(user_id, title, source_url) values
  ('11111111-1111-4111-8111-111111111111', 'Ours', 'https://example.com/a'),
  ('22222222-2222-4222-8222-222222222222', 'Theirs', 'https://example.com/b');
insert into public.pc_search_logs(user_id, query) values
  ('11111111-1111-4111-8111-111111111111', 'cat'), ('22222222-2222-4222-8222-222222222222', 'bat');
insert into public.pc_search_feedback(user_id, person_id, template_id, note) values
  ('11111111-1111-4111-8111-111111111111', 'charlotte', 'ccd5c6ea6de81bc1', 'ours'),
  ('22222222-2222-4222-8222-222222222222', 'sam', 'ccd5c6ea6de81bc1', 'theirs');
insert into public.pc_search_overrides(user_id, template_id, description) values
  ('11111111-1111-4111-8111-111111111111', 'ccd5c6ea6de81bc1', 'ours'),
  ('22222222-2222-4222-8222-222222222222', 'ccd5c6ea6de81bc1', 'theirs');
insert into public.pc_profile_invites(owner_id, person_id, token_hash, created_at, expires_at, revoked_at) values
  ('11111111-1111-4111-8111-111111111111', 'charlotte', repeat('a', 64), now(), now() + interval '7 days', null),
  ('11111111-1111-4111-8111-111111111111', 'charlotte', repeat('b', 64), now(), now() + interval '7 days', now()),
  ('11111111-1111-4111-8111-111111111111', 'violet',    repeat('c', 64), now() - interval '8 days', now() - interval '1 day', null);
-- Live constraint: a link cannot expire before it was created.
select public.test_expect_error($sql$insert into public.pc_profile_invites(owner_id, person_id, token_hash, expires_at)
  values ('22222222-2222-4222-8222-222222222222', 'sam', repeat('9', 64), now() - interval '1 day')$sql$, '23514');

-- 4. Path constraints keep imports inside the owner's own folder.
select public.test_expect_error($sql$insert into public.pc_imports(user_id, name, original_path)
  values ('11111111-1111-4111-8111-111111111111', 'x', '22222222-2222-4222-8222-222222222222/imports/x.pdf')$sql$, '23514');

-- 5. At most one live link per person; revoked history and other people are unaffected.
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

-- 6. Anonymous visitors: nothing at all.
set role anon;
select public.test_expect_error(format('select * from public.%I', relname), '42501')
  from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and relname like 'pc\_%';
select public.test_expect_error('truncate public.pc_choices', '42501');
select public.test_expect_error('select public.pc_submit_search_feedback(null, null, null, null)', '42501');
reset role;

-- 7. A signed-in organizer sees and changes only their own household, in every table.
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-4111-8111-111111111111';
select public.test_assert(not exists (select from public.pc_accounts where user_id <> '11111111-1111-4111-8111-111111111111'), 'accounts');
select public.test_assert((select count(*) = 2 from public.pc_people), 'own people only');
select public.test_assert((select count(*) = 1 from public.pc_choices), 'own choices only');
select public.test_assert((select count(*) = 1 from public.pc_imports), 'own imports only');
select public.test_assert((select count(*) = 1 from public.pc_web_ideas), 'own ideas only');
select public.test_assert((select count(*) = 1 from public.pc_search_logs), 'own search usage only');
select public.test_assert((select count(*) = 1 from public.pc_search_feedback), 'own feedback only');
select public.test_assert((select count(*) = 1 from public.pc_search_overrides), 'own overrides only');
select public.test_expect_error('select * from public.pc_profile_invites', '42501');
select public.test_expect_error('select public.pc_submit_search_feedback(null, null, null, null)', '42501');
select public.test_expect_error(format('truncate public.%I', relname), '42501')
  from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and relname like 'pc\_%';
select public.test_expect_error('delete from public.pc_accounts', '42501');
select public.test_expect_error('update public.pc_search_logs set query = query', '42501');
select public.test_expect_error($sql$insert into public.pc_choices(user_id, person_id, template_id, favorite)
  values ('22222222-2222-4222-8222-222222222222', 'sam', 'ccd5c6ea6de81bc1', true)$sql$, '42501');
select public.test_expect_error($sql$insert into public.pc_web_ideas(user_id, title, source_url)
  values ('22222222-2222-4222-8222-222222222222', 'x', 'https://example.com/x')$sql$, '42501');
select public.test_expect_error($sql$insert into public.pc_search_logs(user_id, query)
  values ('22222222-2222-4222-8222-222222222222', 'xx')$sql$, '42501');
select public.test_expect_error($sql$update public.pc_choices set user_id = '22222222-2222-4222-8222-222222222222'
  where person_id = 'charlotte'$sql$, '42501');
with changed as (update public.pc_choices set final_pick = false where user_id = '22222222-2222-4222-8222-222222222222' returning 1)
  select public.test_assert(count(*) = 0, 'cannot update another household''s choices') from changed;
with changed as (update public.pc_imports set name = 'x' where user_id = '22222222-2222-4222-8222-222222222222' returning 1)
  select public.test_assert(count(*) = 0, 'cannot update another household''s imports') from changed;
with removed as (delete from public.pc_people where user_id = '22222222-2222-4222-8222-222222222222' returning 1)
  select public.test_assert(count(*) = 0, 'cannot delete another household''s people') from removed;
with removed as (delete from public.pc_search_feedback where user_id = '22222222-2222-4222-8222-222222222222' returning 1)
  select public.test_assert(count(*) = 0, 'cannot delete another household''s feedback') from removed;
insert into public.pc_choices(user_id, person_id, template_id, favorite)
  values ('11111111-1111-4111-8111-111111111111', 'violet', 'ccd5c6ea6de81bc1', true);
insert into public.pc_search_logs(user_id, query) values ('11111111-1111-4111-8111-111111111111', 'ghost');
select public.test_assert((select count(*) = 2 from public.pc_choices), 'organizer can still save choices');
reset request.jwt.claim.sub;
reset role;

select public.test_assert((select final_pick from public.pc_choices where user_id = '22222222-2222-4222-8222-222222222222'),
                          'other household''s pick is unchanged');
select public.test_assert((select count(*) = 1 from public.pc_people where user_id = '22222222-2222-4222-8222-222222222222'),
                          'other household''s people are unchanged');
select 'Schema baseline, migrations and cross-household isolation tests passed.' as result;
