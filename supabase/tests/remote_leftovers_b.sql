-- LOCAL TEST ONLY. Replica of what remote-diagnostic.sql reported on the shared project (2026-12-18).
-- Part B leftovers: our old staff table, is_staff(), product-images bucket + 4 policies, 2 files.
begin;
-- on the remote, orders existed when these were created (and was dropped later)
set local check_function_bodies = off;

create table public.staff (user_id uuid primary key references auth.users(id) on delete cascade, name text not null, created_at timestamptz not null default now());
create function public.is_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from staff where user_id = auth.uid());
$$;
alter table public.staff enable row level security;
create policy staff_read_self on public.staff for select using (user_id = auth.uid());
insert into storage.buckets (id, name, public) values ('product-images', 'product-images', true);
create policy product_images_public_read on storage.objects for select using (bucket_id = 'product-images');
create policy product_images_staff_write on storage.objects for insert with check (bucket_id = 'product-images' and is_staff());
create policy product_images_staff_update on storage.objects for update using (bucket_id = 'product-images' and is_staff());
create policy product_images_staff_delete on storage.objects for delete using (bucket_id = 'product-images' and is_staff());
insert into storage.objects (bucket_id, name, metadata) values
  ('product-images', 'products/a.jpg', '{"mimetype":"image/jpeg","size":1000}'),
  ('product-images', 'products/b.jpg', '{"mimetype":"image/jpeg","size":2000}');
commit;
