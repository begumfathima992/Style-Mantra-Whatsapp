-- LOCAL TEST ONLY. Stands in for the other shop that shares the real project: objects in
-- `public` whose names clash with ours, their own storage bucket and an auth user.
-- Modelled on what the shared project's API showed (products/variants with category_id,
-- sku, barcode; a staff-style is_staff() used by their RLS).
begin;
create table public.categories (id uuid primary key default gen_random_uuid(), name text not null);
create table public.products (
  id uuid primary key default gen_random_uuid(), code text, name text not null, description text,
  category_id uuid references public.categories(id), price_pence int not null, image_url text,
  active boolean not null default true, created_at timestamptz default now(), updated_at timestamptz default now());
create table public.variants (
  id uuid primary key default gen_random_uuid(), product_id uuid references public.products(id),
  colour text, size text, sku text, barcode text, stock int not null default 0, low_stock_threshold int,
  created_at timestamptz default now(), image_url text);
create table public.staff (user_id uuid primary key references auth.users(id), name text, created_at timestamptz default now());
create function public.is_staff() returns boolean language sql stable security definer set search_path = public
  as $$ select exists (select 1 from public.staff where user_id = auth.uid()) $$;
create function public.touch_updated_at() returns trigger language plpgsql
  as $$ begin new.updated_at = now(); return new; end $$;
create trigger et_products_touch before update on public.products for each row execute function public.touch_updated_at();
alter table public.products enable row level security;
alter table public.variants enable row level security;
create policy et_products_read on public.products for select using (true);
create policy et_products_staff on public.products for all to authenticated using (public.is_staff());
create policy et_variants_staff on public.variants for all to authenticated using (public.is_staff());
grant select on public.products to anon;
grant select, insert, update, delete on public.products, public.variants to authenticated;
insert into storage.buckets (id, name, public) values ('eastern-threads-images', 'eastern-threads-images', false);
create policy et_images_staff on storage.objects for all to authenticated
  using (bucket_id = 'eastern-threads-images' and public.is_staff());
insert into public.categories (name) values ('Sarees');
insert into public.products (name, price_pence, category_id) select 'ET Saree', 9900, id from public.categories;
commit;
