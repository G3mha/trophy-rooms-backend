-- Product box art. Applied by hand in the Supabase SQL editor (Prisma only
-- manages the public schema).
--
-- Private bucket: nobody reads objects directly. The API signs short-lived
-- URLs with the service key (src/lib/supabase.ts), and deletes replaced,
-- stray and removed files itself.
--
-- Files live under "<productId>/". Storage policies can't read our product
-- tables, so this insert policy only checks that the first folder looks like a
-- product id (a cuid); any signed-in user can upload into any such folder. The
-- real gate is the API: setProductImage only accepts a path under the product's
-- own folder from someone allowed to edit it, and prunes everything else in the
-- folder, so an upload nobody saved is deleted the next time the product's
-- image is set.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('product-images', 'product-images', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Signed-in users upload box art into a product folder" on storage.objects;

create policy "Signed-in users upload box art into a product folder"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'product-images'
    and (storage.foldername(name))[1] ~ '^[a-z0-9]{20,32}$'
  );
