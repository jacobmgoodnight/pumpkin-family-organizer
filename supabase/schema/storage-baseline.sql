-- Private storage buckets and their policies, as live on December 3, 2026.
-- For a disposable Supabase project only (it needs Supabase's storage schema).
-- NEVER run against the live project: the buckets and policies already exist.
begin;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('pc-previews', 'pc-previews', false, 20971520, array['image/jpeg', 'image/png', 'image/webp', 'image/gif']),
  ('pc-family-imports', 'pc-family-imports', false, 20971520, array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);

-- Built-in previews: <uid>/Thumbnails/... and <uid>/Additional_Thumbnails/..., owner only.
create policy pc_private_previews_select on storage.objects for select to authenticated using (
  ((bucket_id = 'pc-previews'::text) and ((storage.foldername(name))[1] = (( select auth.uid() as uid))::text)
   and (exists ( select 1 from public.pc_accounts where (pc_accounts.user_id = ( select auth.uid() as uid))))));
create policy pc_private_previews_insert on storage.objects for insert to authenticated with check (
  ((bucket_id = 'pc-previews'::text) and ((storage.foldername(name))[1] = (( select auth.uid() as uid))::text)
   and (storage.extension(name) = any (array['jpg'::text, 'jpeg'::text, 'png'::text, 'webp'::text, 'gif'::text]))
   and (exists ( select 1 from public.pc_accounts where (pc_accounts.user_id = ( select auth.uid() as uid))))));
create policy pc_private_previews_update on storage.objects for update to authenticated using (
  ((bucket_id = 'pc-previews'::text) and ((storage.foldername(name))[1] = (( select auth.uid() as uid))::text)
   and (owner_id = (( select auth.uid() as uid))::text)))
  with check (
  ((bucket_id = 'pc-previews'::text) and ((storage.foldername(name))[1] = (( select auth.uid() as uid))::text)
   and (storage.extension(name) = any (array['jpg'::text, 'jpeg'::text, 'png'::text, 'webp'::text, 'gif'::text]))
   and (owner_id = (( select auth.uid() as uid))::text)));

-- Family imports and private originals: <uid>/imports/..., owner only.
create policy pc_family_imports_read on storage.objects for select to authenticated using (
  ((bucket_id = 'pc-family-imports'::text) and ((storage.foldername(name))[1] = (( select auth.uid() as uid))::text)
   and ((storage.foldername(name))[2] = 'imports'::text)));
create policy pc_family_imports_add on storage.objects for insert to authenticated with check (
  ((bucket_id = 'pc-family-imports'::text) and ((storage.foldername(name))[1] = (( select auth.uid() as uid))::text)
   and ((storage.foldername(name))[2] = 'imports'::text)
   and (storage.extension(name) = any (array['jpg'::text, 'jpeg'::text, 'png'::text, 'webp'::text, 'pdf'::text]))));
create policy pc_family_imports_update on storage.objects for update to authenticated using (
  ((bucket_id = 'pc-family-imports'::text) and ((storage.foldername(name))[1] = (( select auth.uid() as uid))::text)
   and ((storage.foldername(name))[2] = 'imports'::text)))
  with check (
  ((bucket_id = 'pc-family-imports'::text) and ((storage.foldername(name))[1] = (( select auth.uid() as uid))::text)
   and ((storage.foldername(name))[2] = 'imports'::text)
   and (storage.extension(name) = any (array['jpg'::text, 'jpeg'::text, 'png'::text, 'webp'::text, 'pdf'::text]))));
create policy pc_family_imports_delete on storage.objects for delete to authenticated using (
  ((bucket_id = 'pc-family-imports'::text) and ((storage.foldername(name))[1] = (( select auth.uid() as uid))::text)
   and ((storage.foldername(name))[2] = 'imports'::text)));

commit;
