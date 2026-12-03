-- Security hardening for the family tables (December 2, 2026).
--
-- Additive and idempotent: it only removes table privileges that no client uses
-- and adds one partial unique index. It never inserts, updates or deletes rows.
-- See supabase/MIGRATIONS.md for the pre-check and rollback before applying.
begin;

-- 1. Supabase's default privileges grant TRUNCATE, REFERENCES and TRIGGER on new
--    public tables to anon and authenticated. TRUNCATE bypasses row-level
--    security, and no browser code needs the other two. (The same tightening was
--    applied to pc_builtin_originals in 20261115013756.)
-- 2. The organizer always signs in and family members go through the Edge
--    Functions, so the anon role needs no access to any family table. RLS already
--    hides every row from anon; this removes the privileges as well.
do $$
declare
  t text;
begin
  for t in
    select c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p') and c.relname like 'pc\_%' escape '\'
  loop
    execute format('revoke truncate, references, trigger on table public.%I from public, anon, authenticated', t);
    execute format('revoke all on table public.%I from anon', t);
  end loop;
end $$;

-- 3. pc_profile_invites is server-only (documented in SCHEMA_BASELINE.md): RLS on,
--    zero policies, zero grants to clients. Re-assert that, and allow at most one
--    live (non-revoked) link per family member. The invitation function already
--    revokes the previous link before creating a new one; the index closes the
--    race between two simultaneous creates for the same person.
do $$
begin
  if to_regclass('public.pc_profile_invites') is not null then
    revoke all on table public.pc_profile_invites from public, anon, authenticated;
    alter table public.pc_profile_invites enable row level security;
    create unique index if not exists pc_profile_invites_one_live_per_person
      on public.pc_profile_invites (owner_id, person_id)
      where revoked_at is null;
  end if;
end $$;

commit;
