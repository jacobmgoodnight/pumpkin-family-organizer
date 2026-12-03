# Database migrations

Migrations in `supabase/migrations/` are applied by hand to the live project
(`wljddcebgmqzrgxjebkn`) after review. Nothing in this repository applies them
automatically, and CI only runs them against a disposable PostgreSQL container.

| File | What it does | Status |
| --- | --- | --- |
| `schema/baseline.sql` | The seven original family tables, their RLS policies, grants and Realtime publication (created before migrations were tracked) | Live; snapshot, never re-run |
| `schema/storage-baseline.sql` | The two private buckets and their owner-folder storage policies | Live; snapshot, never re-run |
| `migrations/20261104180736_add_family_search_feedback.sql` | Search-correction feedback and overrides (formerly `supabase/search-feedback.sql`) | Applied |
| `migrations/20261106200416_builtin_originals.sql` | Creates `pc_builtin_originals` with owner-only RLS | Applied |
| `migrations/20261115013756_builtin_originals_tighten_grants.sql` | Revokes `TRUNCATE`/`REFERENCES`/`TRIGGER` on it | Applied |
| `migrations/20261202141157_security_hardening.sql` | See below | Applied December 2, 2026 |

## Schema baseline and drift check

`schema/baseline.sql` and `schema/storage-baseline.sql` were captured from the
live catalog on December 3, 2026, using read-only queries. They are snapshots
for disposable databases only. The tables already exist in production, which is
also why they are not in `migrations/` (where `supabase db push` would try to
create them again).

Replaying `schema/baseline.sql` and then every migration in version order
reproduces the live public schema exactly. On December 3, 2026 the
`schema/fingerprint.sql` hashes of the rebuilt schema and of production were
identical in all six sections (57 columns, 51 constraints, 21 indexes,
31 policies, 101 grants, RLS on 10 tables). CI rebuilds the schema on
PostgreSQL 17, the same major version as production, and fails if the
fingerprint differs from `tests/schema-fingerprint.expected`.

**When you change the schema:**
1. Add a migration to `migrations/`.
2. Add its `\ir` line to `tests/security-hardening-rls.sql`, in version order.
3. Apply it to production, then rename the file to the version Supabase recorded.
4. Run `schema/fingerprint.sql` on production (read-only) and paste the output
   into `tests/schema-fingerprint.expected`.

**To check for drift at any time,** run `schema/fingerprint.sql` in the SQL editor
and compare it with `tests/schema-fingerprint.expected`. Any difference means a
change was made in the dashboard but not recorded here.

## 20261202141157_security_hardening.sql

Additive and idempotent. It changes privileges and adds one index. **It never
inserts, updates or deletes rows.**

**Applied to the live project on December 2, 2026** (recorded as version
`20261202141157`). The pre-check found no duplicate live links. A read-only audit
just before applying showed that the live grants were already tight: no `anon`
privileges and no `TRUNCATE`/`REFERENCES`/`TRIGGER` on any family table. So in
production only the unique index is new; the rest guards future tables and fresh
environments. After applying, the security advisor lists only the expected
`rls_enabled_no_policy` (invitations, by design) and leaked-password protection.

1. On every `public.pc_*` table: revokes `TRUNCATE`, `REFERENCES` and `TRIGGER`
   from `public`, `anon` and `authenticated` (Supabase grants these by default;
   `TRUNCATE` ignores row-level security), and revokes all privileges from
   `anon`. The organizer always signs in, and family members only reach data
   through the Edge Functions (service role), so neither path uses these
   privileges.
2. `pc_profile_invites`: re-asserts RLS on with zero client privileges, as
   `SCHEMA_BASELINE.md` documents, and adds the partial unique index
   `pc_profile_invites_one_live_per_person (owner_id, person_id) WHERE revoked_at IS NULL`.
   This guarantees at most one live link per family member, even if two "create
   link" requests for the same person race. The updated `pumpkin-profile-invites`
   function revokes the old link and retries once when that index rejects an insert.

### Before applying

Run this read-only check in the SQL editor. It must return no rows, or the index
creation fails (the whole migration then rolls back and nothing changes):

```sql
select owner_id, person_id, count(*)
from public.pc_profile_invites
where revoked_at is null
group by 1, 2
having count(*) > 1;
```

If rows come back, decide with the organizer which link should stay live, and
revoke the others with the organizer panel. Do not delete rows.

Also run `supabase/schema-audit.sql` before and after, and compare the
privileges section.

### Apply order

Either order is safe. The updated function works with or without the index. The
currently deployed function also works with it: a rare simultaneous double-create
gets a retryable "Unable to complete this request" instead of a second live link.

1. Deploy the updated `pumpkin-profile-invites` Edge Function:
   `supabase functions deploy pumpkin-profile-invites --no-verify-jwt --project-ref wljddcebgmqzrgxjebkn`
2. Apply the migration (SQL editor or `supabase db push`).
3. Re-run the security advisor and `schema-audit.sql`.

### Rollback

Only needed if something unexpected relies on the revoked privileges:

```sql
drop index if exists public.pc_profile_invites_one_live_per_person;
-- Re-grant only what is proven necessary. Never re-grant TRUNCATE.
-- grant select, insert, update, delete on public.<table> to authenticated;
```

### Tests

`tests/security-hardening-rls.sql` (CI job "Built-in originals database
permissions") builds stand-in family tables from `SCHEMA_BASELINE.md` with
Supabase's default grants, applies all migrations twice, and checks:

- row counts are unchanged;
- `anon` has no privileges on any family table, and nobody has `TRUNCATE`;
- the signed-in organizer keeps `SELECT`/`INSERT`/`UPDATE`/`DELETE`;
- `pc_profile_invites` stays server-only, with zero client policies;
- a second live link for the same person is rejected, revoked history is kept;
- one household cannot read, insert, update, re-assign or delete another's rows.

The stand-ins reproduce the documented `auth.uid() = user_id` policies. They do
not prove the live policies match. Run `schema-audit.sql` against the live
project to confirm that.
