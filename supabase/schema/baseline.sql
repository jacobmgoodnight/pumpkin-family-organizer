-- Baseline of the family tables that predate supabase/migrations/.
--
-- Captured from the live project's catalog on December 3, 2026 (read-only
-- queries: columns, constraints, indexes, policies, grants, publication).
-- Replaying this file and then every file in supabase/migrations/ in version
-- order reproduces the live public schema. Storage buckets and policies are in
-- storage-baseline.sql because they need Supabase's storage schema.
--
-- NEVER run this against the live project: every table already exists there.
-- It is for disposable databases (CI, a separate test project) only.
begin;

-- Households: one row per signed-in organizer account.
create table public.pc_accounts (
  user_id uuid not null,
  created_at timestamp with time zone default now() not null,
  constraint pc_accounts_pkey primary key (user_id),
  constraint pc_accounts_user_id_fkey foreign key (user_id) references auth.users(id) on delete cascade
);

-- Family members. Profiles are not security principals; the account is.
create table public.pc_people (
  user_id uuid not null,
  person_id text not null,
  display_name text not null,
  constraint pc_people_pkey primary key (user_id, person_id),
  constraint pc_people_user_id_fkey foreign key (user_id) references public.pc_accounts(user_id) on delete cascade,
  constraint pc_people_person_id_check check (((length(person_id) >= 1) and (length(person_id) <= 80))),
  constraint pc_people_display_name_check check (((length(display_name) >= 1) and (length(display_name) <= 32)))
);

-- Favorites and final picks.
create table public.pc_choices (
  user_id uuid not null,
  person_id text not null,
  template_id text not null,
  favorite boolean default false not null,
  final_pick boolean default false not null,
  updated_at timestamp with time zone default now() not null,
  constraint pc_choices_pkey primary key (user_id, person_id, template_id),
  constraint pc_choices_user_id_person_id_fkey foreign key (user_id, person_id) references public.pc_people(user_id, person_id) on delete cascade,
  constraint pc_choices_template_id_check check (((length(template_id) >= 1) and (length(template_id) <= 160)))
);
create index pc_choices_user_id_idx on public.pc_choices using btree (user_id);

-- Private family imports; files live under <uid>/imports/ in pc-family-imports.
create table public.pc_imports (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  name text not null,
  category text default 'Family imports'::text not null,
  tags text[] default '{}'::text[] not null,
  difficulty text default ''::text not null,
  thumbnail_path text,
  original_path text,
  origin text default 'upload'::text not null,
  source_url text,
  source_name text,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  constraint pc_imports_pkey primary key (id),
  constraint pc_imports_user_id_fkey foreign key (user_id) references public.pc_accounts(user_id) on delete cascade,
  constraint pc_imports_name_check check (((char_length(name) >= 1) and (char_length(name) <= 160))),
  constraint pc_imports_category_check check (((char_length(category) >= 1) and (char_length(category) <= 80))),
  constraint pc_imports_difficulty_check check ((char_length(difficulty) <= 40)),
  constraint pc_imports_origin_check check ((origin = any (array['upload'::text, 'web'::text]))),
  constraint pc_imports_check check (((thumbnail_path is not null) or (original_path is not null))),
  constraint pc_imports_check1 check (((thumbnail_path is null) or ("left"(thumbnail_path, (length((user_id)::text) + 9)) = ((user_id)::text || '/imports/'::text)))),
  constraint pc_imports_check2 check (((original_path is null) or ("left"(original_path, (length((user_id)::text) + 9)) = ((user_id)::text || '/imports/'::text))))
);
create index pc_imports_owner_added_idx on public.pc_imports using btree (user_id, created_at desc);

-- Saved web ideas (links only, no files).
create table public.pc_web_ideas (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  title text not null,
  source_url text not null,
  preview_url text,
  source_name text,
  search_term text default ''::text not null,
  created_at timestamp with time zone default now() not null,
  constraint pc_web_ideas_pkey primary key (id),
  constraint pc_web_ideas_user_id_fkey foreign key (user_id) references public.pc_accounts(user_id) on delete cascade,
  constraint pc_web_ideas_user_id_source_url_key unique (user_id, source_url),
  constraint pc_web_ideas_title_check check (((char_length(title) >= 1) and (char_length(title) <= 220))),
  constraint pc_web_ideas_source_url_check check (((char_length(source_url) >= 10) and (char_length(source_url) <= 1500))),
  constraint pc_web_ideas_preview_url_check check ((char_length(preview_url) <= 1500)),
  constraint pc_web_ideas_source_name_check check ((char_length(source_name) <= 160)),
  constraint pc_web_ideas_search_term_check check ((char_length(search_term) <= 120))
);
create index pc_web_ideas_owner_idx on public.pc_web_ideas using btree (user_id, created_at desc);

-- Image-search usage, counted for the 15/hour and 40/day household limits.
create table public.pc_search_logs (
  id bigint generated by default as identity not null,
  user_id uuid not null,
  query text not null,
  created_at timestamp with time zone default now() not null,
  constraint pc_search_logs_pkey primary key (id),
  constraint pc_search_logs_user_id_fkey foreign key (user_id) references public.pc_accounts(user_id) on delete cascade,
  constraint pc_search_logs_query_check check (((char_length(query) >= 2) and (char_length(query) <= 130)))
);
create index pc_search_logs_owner_time_idx on public.pc_search_logs using btree (user_id, created_at desc);

-- Family-member links. Server-only: RLS on, zero policies, zero client grants.
-- Only SHA-256 hashes of the link secrets are stored.
create table public.pc_profile_invites (
  id uuid default gen_random_uuid() not null,
  owner_id uuid not null,
  person_id text not null,
  token_hash text not null,
  created_at timestamp with time zone default now() not null,
  expires_at timestamp with time zone not null,
  revoked_at timestamp with time zone,
  constraint pc_profile_invites_pkey primary key (id),
  constraint pc_profile_invites_token_hash_key unique (token_hash),
  constraint pc_profile_invites_owner_id_fkey foreign key (owner_id) references public.pc_accounts(user_id) on delete cascade,
  constraint pc_profile_invites_person_fkey foreign key (owner_id, person_id) references public.pc_people(user_id, person_id) on delete cascade,
  constraint pc_profile_invites_token_hash_check check ((token_hash ~ '^[0-9a-f]{64}$'::text)),
  constraint pc_profile_invites_expiry_check check ((expires_at > created_at))
);
create index pc_profile_invites_owner_idx on public.pc_profile_invites using btree (owner_id, person_id, created_at desc);
create index pc_profile_invites_expiry_idx on public.pc_profile_invites using btree (expires_at) where (revoked_at is null);

-- Row-level security: every client policy is scoped to the signed-in owner.
alter table public.pc_accounts enable row level security;
alter table public.pc_people enable row level security;
alter table public.pc_choices enable row level security;
alter table public.pc_imports enable row level security;
alter table public.pc_web_ideas enable row level security;
alter table public.pc_search_logs enable row level security;
alter table public.pc_profile_invites enable row level security;

create policy pc_accounts_insert on public.pc_accounts for insert to authenticated with check ((( select auth.uid() as uid) = user_id));
create policy pc_accounts_select on public.pc_accounts for select to authenticated using ((( select auth.uid() as uid) = user_id));
create policy pc_accounts_update on public.pc_accounts for update to authenticated using ((user_id = ( select auth.uid() as uid))) with check ((user_id = ( select auth.uid() as uid)));

create policy pc_people_select on public.pc_people for select to authenticated using ((( select auth.uid() as uid) = user_id));
create policy pc_people_insert on public.pc_people for insert to authenticated with check ((( select auth.uid() as uid) = user_id));
create policy pc_people_update on public.pc_people for update to authenticated using ((( select auth.uid() as uid) = user_id)) with check ((( select auth.uid() as uid) = user_id));
create policy pc_people_delete on public.pc_people for delete to authenticated using ((( select auth.uid() as uid) = user_id));

create policy pc_choices_select on public.pc_choices for select to authenticated using ((( select auth.uid() as uid) = user_id));
create policy pc_choices_insert on public.pc_choices for insert to authenticated with check ((( select auth.uid() as uid) = user_id));
create policy pc_choices_update on public.pc_choices for update to authenticated using ((( select auth.uid() as uid) = user_id)) with check ((( select auth.uid() as uid) = user_id));
create policy pc_choices_delete on public.pc_choices for delete to authenticated using ((( select auth.uid() as uid) = user_id));

create policy pc_imports_read on public.pc_imports for select to authenticated using ((user_id = ( select auth.uid() as uid)));
create policy pc_imports_create on public.pc_imports for insert to authenticated with check ((user_id = ( select auth.uid() as uid)));
create policy pc_imports_edit on public.pc_imports for update to authenticated using ((user_id = ( select auth.uid() as uid))) with check ((user_id = ( select auth.uid() as uid)));
create policy pc_imports_remove on public.pc_imports for delete to authenticated using ((user_id = ( select auth.uid() as uid)));

create policy pc_web_ideas_read on public.pc_web_ideas for select to authenticated using ((user_id = ( select auth.uid() as uid)));
create policy pc_web_ideas_create on public.pc_web_ideas for insert to authenticated with check ((user_id = ( select auth.uid() as uid)));
create policy pc_web_ideas_edit on public.pc_web_ideas for update to authenticated using ((user_id = ( select auth.uid() as uid))) with check ((user_id = ( select auth.uid() as uid)));
create policy pc_web_ideas_remove on public.pc_web_ideas for delete to authenticated using ((user_id = ( select auth.uid() as uid)));

create policy pc_search_logs_read on public.pc_search_logs for select to authenticated using ((user_id = ( select auth.uid() as uid)));
create policy pc_search_logs_add on public.pc_search_logs for insert to authenticated with check ((user_id = ( select auth.uid() as uid)));

-- Privileges exactly as live: nothing for anon, only what the organizer uses.
revoke all on public.pc_accounts, public.pc_people, public.pc_choices, public.pc_imports,
  public.pc_web_ideas, public.pc_search_logs, public.pc_profile_invites from public, anon, authenticated;
grant select, insert, update on public.pc_accounts to authenticated;
grant select, insert, update, delete on public.pc_people, public.pc_choices, public.pc_imports, public.pc_web_ideas to authenticated;
grant select, insert on public.pc_search_logs to authenticated;
grant all on public.pc_accounts, public.pc_people, public.pc_choices, public.pc_imports,
  public.pc_web_ideas, public.pc_search_logs, public.pc_profile_invites to service_role;

-- Realtime sync between devices (only where Supabase Realtime exists).
do $$
begin
  if exists (select from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.pc_choices, public.pc_imports, public.pc_web_ideas, public.pc_people;
  end if;
end $$;

commit;
