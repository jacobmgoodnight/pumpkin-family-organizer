-- Read-only schema fingerprint of the family tables: one md5 per section
-- (columns, constraints, indexes, policies, grants, RLS). Safe on production.
-- Run it on the live project and compare with tests/schema-fingerprint.expected:
-- any difference means the live schema and this repository have drifted apart.
with t as (select c.oid, c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and c.relname like 'pc\_%'),
d as (
select t.relname||'|col|'||a.attname||'|'||format_type(a.atttypid,a.atttypmod)||'|'||coalesce(pg_get_expr(ad.adbin,ad.adrelid),'')||'|'||a.attnotnull::text||'|'||a.attidentity::text as x
 from t join pg_attribute a on a.attrelid=t.oid and a.attnum>0 and not a.attisdropped left join pg_attrdef ad on ad.adrelid=t.oid and ad.adnum=a.attnum
union all select t.relname||'|con|'||co.conname||'|'||pg_get_constraintdef(co.oid) from t join pg_constraint co on co.conrelid=t.oid
union all select tablename||'|idx|'||indexdef from pg_indexes where schemaname='public' and tablename like 'pc\_%'
union all select tablename||'|pol|'||policyname||'|'||cmd||'|'||array_to_string(roles,',')||'|'||coalesce(qual,'')||'|'||coalesce(with_check,'') from pg_policies where schemaname='public' and tablename like 'pc\_%'
union all select table_name||'|grant|'||grantee||'|'||privilege_type from information_schema.role_table_grants where table_schema='public' and table_name like 'pc\_%' and grantee in ('anon','authenticated','PUBLIC','service_role')
union all select t.relname||'|rls|'||c.relrowsecurity::text from t join pg_class c on c.oid=t.oid
)
select section, count(*) n, md5(string_agg(x, E'\n' order by x)) h from (select split_part(x,'|',2) section, x from d) s group by section order by section;
