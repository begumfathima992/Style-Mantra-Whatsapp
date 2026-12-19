-- LOCAL TEST ONLY. Eastern Threads' side of the shared project, as far as the API + diagnostic showed:
-- products/variants with their own columns, their touch_updated_at() (":=" body), a products_touch
-- trigger, is_owner()/is_member()/app_role(), profiles, a POS sequence, and their current privileges.
begin;
create table public.categories (id uuid primary key default gen_random_uuid(), name text not null);
create table public.profiles (id uuid primary key references auth.users(id), role text not null default 'member');
create sequence public.receipt_seq;
create table public.receipt_counter (id int primary key default nextval('public.receipt_seq'), last int not null default 0);
create table public.products (
  id uuid primary key default gen_random_uuid(), code text, name text not null, description text,
  category_id uuid references public.categories(id), price_pence int not null, image_url text,
  active boolean not null default true, created_at timestamptz default now(), updated_at timestamptz default now());
create table public.variants (
  id uuid primary key default gen_random_uuid(), product_id uuid references public.products(id), colour text, size text,
  sku text, barcode text, stock int not null default 0, low_stock_threshold int, created_at timestamptz default now(), image_url text);
create function public.touch_updated_at() returns trigger language plpgsql as $$ begin new.updated_at := now(); return new; end; $$;
create trigger products_touch before update on public.products for each row execute function public.touch_updated_at();
create function public.app_role() returns text language sql stable security definer set search_path = public
  as $$ select role from public.profiles where id = auth.uid() $$;
create function public.is_member() returns boolean language sql stable security definer set search_path = public
  as $$ select exists (select 1 from public.profiles where id = auth.uid()) $$;
create function public.is_owner() returns boolean language sql stable security definer set search_path = public
  as $$ select public.app_role() = 'owner' $$;
alter table public.products enable row level security;
alter table public.variants enable row level security;
create policy et_products_members on public.products for all to authenticated using (public.is_member());
create policy et_variants_members on public.variants for all to authenticated using (public.is_member());
revoke all on public.products, public.variants from anon, authenticated;
grant select, insert, update, delete on public.products to authenticated;
grant select, delete on public.variants to authenticated;
insert into public.categories (name) values ('Sarees');
insert into public.products (name, price_pence, category_id) select 'ET Saree', 9900, id from public.categories;
commit;
