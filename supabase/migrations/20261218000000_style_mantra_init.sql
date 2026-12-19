-- Style Mantra — initial schema.
--
-- This Supabase project is SHARED with another shop (Eastern Threads), which owns `public`.
-- Rules for this file and every future migration:
--   * Every object lives in schema `style_mantra` and is referenced schema-qualified.
--   * Nothing in `public`, no other bucket, and no auth.users row is created, altered or dropped.
--   * No `create or replace`: a name clash must fail loudly, never silently overwrite.
--   * Functions run with `search_path = ''`, so an unqualified name can't resolve into `public`.
--   * The whole file is one transaction: it applies completely or not at all.
-- Money is always integer pence (GBP). Phones are always E.164 (+447...).

begin;

create schema if not exists style_mantra;
comment on schema style_mantra is 'Style Mantra shop. Owned by the Style Mantra app; do not use from Eastern Threads.';

-- ─── Codes ──────────────────────────────────────────────────────────────────
create sequence style_mantra.product_code_seq start 101;
create sequence style_mantra.order_code_seq start 1001;

-- ─── Staff ──────────────────────────────────────────────────────────────────
-- auth.users is shared with Eastern Threads: being signed in means nothing here.
-- Only users listed in this table can use /admin or pass any staff RLS policy.
create table style_mantra.staff (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  role       text not null default 'staff' check (role in ('owner', 'staff')),
  name       text not null default '',
  created_at timestamptz not null default now()
);

create function style_mantra.is_staff() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from style_mantra.staff s where s.user_id = (select auth.uid()));
$$;

create function style_mantra.is_owner() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from style_mantra.staff s where s.user_id = (select auth.uid()) and s.role = 'owner');
$$;

-- ─── Products ───────────────────────────────────────────────────────────────
create type style_mantra.product_category as enum ('party', 'bridal', 'everyday', 'eid', 'sale');

create table style_mantra.products (
  id             uuid primary key default gen_random_uuid(),
  code           text not null unique default ('SM-' || nextval('style_mantra.product_code_seq')),
  name           text not null check (length(name) between 1 and 120),
  description    text not null default '',
  price_pence    integer not null check (price_pence > 0),
  images         text[] not null default '{}',           -- public Storage URLs, first = cover
  category       style_mantra.product_category not null default 'everyday',
  active         boolean not null default false,         -- false = draft
  published_at   timestamptz,                            -- first time it went active
  wa_catalog_id  text,                                   -- retailer_id in the Meta catalogue once synced
  wa_synced_at   timestamptz,
  wa_sync_error  text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index products_active_category_idx on style_mantra.products (active, category);
create index products_published_at_idx on style_mantra.products (published_at);

create table style_mantra.variants (
  id          uuid primary key default gen_random_uuid(),
  product_id  uuid not null references style_mantra.products (id) on delete cascade,
  size        text not null default 'One size',
  colour      text not null default '',
  stock       integer not null default 0 check (stock >= 0),
  reserved    integer not null default 0 check (reserved >= 0),  -- held by pending orders
  created_at  timestamptz not null default now(),
  unique (product_id, size, colour),
  check (reserved <= stock)
);
create index variants_product_idx on style_mantra.variants (product_id);

-- ─── Customers ──────────────────────────────────────────────────────────────
-- opted_in      = consented to MARKETING (new arrivals etc.)
-- opted_out_at  = replied STOP. While set, we send NOTHING, not even order updates.
create table style_mantra.customers (
  id             uuid primary key default gen_random_uuid(),
  name           text not null default '',
  phone_e164     text not null unique check (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  opted_in       boolean not null default false,
  opted_in_at    timestamptz,
  opt_in_source  text,          -- 'join_page:till', 'csv_import', 'whatsapp_reply'...
  opt_in_wording text,          -- exact consent text shown, for the GDPR record
  opted_out_at   timestamptz,
  created_at     timestamptz not null default now(),
  check (not (opted_in and opted_out_at is not null))
);
create index customers_marketable_idx on style_mantra.customers (opted_in) where opted_out_at is null;

-- ─── Orders ─────────────────────────────────────────────────────────────────
create type style_mantra.order_status as enum ('pending', 'paid', 'ready', 'collected', 'shipped', 'cancelled');
create type style_mantra.fulfilment_type as enum ('collect', 'delivery');

create table style_mantra.orders (
  id                    uuid primary key default gen_random_uuid(),
  code                  text not null unique default ('SM-' || nextval('style_mantra.order_code_seq')),
  customer_id           uuid references style_mantra.customers (id) on delete set null,  -- null until Stripe gives us a phone
  items                 jsonb not null check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) > 0),
  total_pence           integer not null check (total_pence > 0),
  fulfilment            style_mantra.fulfilment_type not null,
  address               jsonb,
  status                style_mantra.order_status not null default 'pending',
  stripe_session_id     text unique,
  stripe_payment_intent text,
  tracking              text,
  ref                   text,          -- attribution (?ref=)
  -- set null (not restrict): Eastern Threads must always be able to delete a shared auth user
  created_by            uuid references auth.users (id) on delete set null,
  paid_at               timestamptz,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);
create index orders_status_created_idx on style_mantra.orders (status, created_at desc);
create index orders_customer_idx on style_mantra.orders (customer_id);

-- ─── Broadcasts (one "new_arrival" send, may cover several products) ───────
create type style_mantra.broadcast_status as enum ('draft', 'queued', 'sending', 'done', 'cancelled');

create table style_mantra.broadcasts (
  id           uuid primary key default gen_random_uuid(),
  template     text not null default 'new_arrival',
  product_ids  uuid[] not null default '{}',
  status       style_mantra.broadcast_status not null default 'draft',
  for_date     date not null default (now() at time zone 'Europe/London')::date,
  created_by   uuid references auth.users (id) on delete set null,
  queued_at    timestamptz,
  created_at   timestamptz not null default now()
);
-- at most one open "combined send" per day
create unique index broadcasts_one_draft_per_day on style_mantra.broadcasts (for_date) where status = 'draft';

-- ─── Outbound queue ─────────────────────────────────────────────────────────
create type style_mantra.job_status as enum ('queued', 'sending', 'sent', 'failed', 'skipped');

create table style_mantra.message_queue (
  id               uuid primary key default gen_random_uuid(),
  customer_id      uuid not null references style_mantra.customers (id) on delete cascade,
  template         text not null,
  kind             text not null check (kind in ('marketing', 'utility')),
  params           jsonb not null default '{}',   -- template variables, built into components at send time
  status           style_mantra.job_status not null default 'queued',
  attempts         integer not null default 0,
  max_attempts     integer not null default 5,
  next_attempt_at  timestamptz not null default now(),
  locked_at        timestamptz,
  last_error       text,
  idempotency_key  text not null unique,           -- e.g. 'order_ready:<order id>' or 'bc:<broadcast>:<customer>'
  broadcast_id     uuid references style_mantra.broadcasts (id) on delete set null,
  order_id         uuid references style_mantra.orders (id) on delete set null,
  wa_message_id    text,
  created_at       timestamptz not null default now(),
  sent_at          timestamptz
);
create index message_queue_due_idx on style_mantra.message_queue (next_attempt_at) where status = 'queued';

-- ─── Message log (send results + delivery statuses) ────────────────────────
create table style_mantra.message_log (
  id             uuid primary key default gen_random_uuid(),
  customer_id    uuid references style_mantra.customers (id) on delete set null,
  template       text not null,
  status         text not null,   -- accepted | sent | delivered | read | failed | skipped
  wa_message_id  text unique,
  error          text,
  job_id         uuid references style_mantra.message_queue (id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index message_log_customer_idx on style_mantra.message_log (customer_id, created_at desc);

-- ─── Webhook idempotency ────────────────────────────────────────────────────
create table style_mantra.webhook_events (
  source       text not null,     -- 'stripe' | 'whatsapp'
  event_id     text not null,
  received_at  timestamptz not null default now(),
  primary key (source, event_id)
);

-- ─── Inbound messages (only used by the /admin/inbox fallback) ─────────────
create table style_mantra.inbound_messages (
  id             uuid primary key default gen_random_uuid(),
  customer_id    uuid references style_mantra.customers (id) on delete set null,
  wa_message_id  text unique not null,
  type           text not null,
  body           text,
  received_at    timestamptz not null default now()
);

-- ─── updated_at triggers ────────────────────────────────────────────────────
create function style_mantra.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at = now();
  return new;
end $$;
create trigger products_touch before update on style_mantra.products    for each row execute function style_mantra.touch_updated_at();
create trigger orders_touch   before update on style_mantra.orders      for each row execute function style_mantra.touch_updated_at();
create trigger mlog_touch     before update on style_mantra.message_log for each row execute function style_mantra.touch_updated_at();

-- ─── Stock: hold / commit / release ─────────────────────────────────────────
-- items: [{ "variant_id": uuid, "qty": int }, ...]. Raises 'out_of_stock:<id>' if any line can't be held.
create function style_mantra.hold_stock(items jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  line jsonb;
  v style_mantra.variants%rowtype;
begin
  for line in select value from jsonb_array_elements(items) order by (value->>'variant_id') loop
    select * into v from style_mantra.variants where id = (line->>'variant_id')::uuid for update;
    if not found then
      raise exception 'variant_not_found:%', line->>'variant_id';
    end if;
    if v.stock - v.reserved < (line->>'qty')::int then
      raise exception 'out_of_stock:%', v.id using errcode = 'P0001';
    end if;
    update style_mantra.variants set reserved = reserved + (line->>'qty')::int where id = v.id;
  end loop;
end $$;

-- Hold stock and create the pending order in ONE transaction.
create function style_mantra.create_pending_order(
  p_items jsonb, p_total_pence int, p_fulfilment style_mantra.fulfilment_type,
  p_customer_id uuid, p_ref text, p_created_by uuid
) returns style_mantra.orders
language plpgsql security definer set search_path = '' as $$
declare
  o style_mantra.orders;
begin
  perform style_mantra.hold_stock(p_items);
  insert into style_mantra.orders (items, total_pence, fulfilment, customer_id, ref, created_by)
  values (p_items, p_total_pence, p_fulfilment, p_customer_id, p_ref, p_created_by)
  returning * into o;
  return o;
end $$;

-- pending -> paid: turns the hold into a real decrement. Returns false if the order
-- wasn't pending (already processed = idempotent no-op).
create function style_mantra.mark_order_paid(
  p_order_id uuid, p_customer_id uuid, p_address jsonb, p_payment_intent text
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  o style_mantra.orders%rowtype;
  line jsonb;
begin
  select * into o from style_mantra.orders where id = p_order_id for update;
  if not found or o.status <> 'pending' then
    return false;
  end if;
  for line in select value from jsonb_array_elements(o.items) loop
    update style_mantra.variants
       set stock    = greatest(stock - (line->>'qty')::int, 0),
           reserved = greatest(reserved - (line->>'qty')::int, 0)
     where id = (line->>'variant_id')::uuid;
  end loop;
  update style_mantra.orders
     set status = 'paid', paid_at = now(),
         customer_id = coalesce(p_customer_id, customer_id),
         address = coalesce(p_address, address),
         stripe_payment_intent = p_payment_intent
   where id = p_order_id;
  return true;
end $$;

-- pending -> cancelled, releasing the hold. Idempotent.
create function style_mantra.cancel_pending_order(p_order_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  o style_mantra.orders%rowtype;
  line jsonb;
begin
  select * into o from style_mantra.orders where id = p_order_id for update;
  if not found or o.status <> 'pending' then
    return false;
  end if;
  for line in select value from jsonb_array_elements(o.items) loop
    update style_mantra.variants
       set reserved = greatest(reserved - (line->>'qty')::int, 0)
     where id = (line->>'variant_id')::uuid;
  end loop;
  update style_mantra.orders set status = 'cancelled' where id = p_order_id;
  return true;
end $$;

-- ─── Queue: claim due jobs (SKIP LOCKED so parallel workers never double-send)
-- p_include_marketing = false during quiet hours: marketing waits, utility still goes.
create function style_mantra.claim_message_jobs(p_limit int, p_include_marketing boolean default true)
returns setof style_mantra.message_queue
language plpgsql security definer set search_path = '' as $$
begin
  -- recover jobs stuck in 'sending' (worker crashed) after 5 minutes
  update style_mantra.message_queue
     set status = 'queued', locked_at = null
   where status = 'sending' and locked_at < now() - interval '5 minutes';

  return query
  update style_mantra.message_queue q
     set status = 'sending', locked_at = now(), attempts = q.attempts + 1
   where q.id in (
     select m.id from style_mantra.message_queue m
      where m.status = 'queued' and m.next_attempt_at <= now()
        and (p_include_marketing or m.kind = 'utility')
      order by (m.kind = 'utility') desc, m.next_attempt_at
      limit p_limit
      for update skip locked)
  returning q.*;
end $$;

-- Postgres grants EXECUTE to PUBLIC on new functions; take it away. Grants are in the next migration.
revoke execute on all functions in schema style_mantra from public;

-- ─── Broadcast stats for the Sends page ─────────────────────────────────────
create view style_mantra.broadcast_stats with (security_invoker = true) as
select q.broadcast_id,
       count(*)                                                     as total,
       count(*) filter (where q.status in ('queued', 'sending'))    as pending,
       count(*) filter (where q.status = 'sent')                    as sent,
       count(*) filter (where q.status = 'failed')                  as failed,
       count(*) filter (where q.status = 'skipped')                 as skipped,
       count(l.id) filter (where l.status in ('delivered', 'read')) as delivered,
       count(l.id) filter (where l.status = 'read')                 as read
  from style_mantra.message_queue q
  left join style_mantra.message_log l on l.wa_message_id = q.wa_message_id
 where q.broadcast_id is not null
 group by q.broadcast_id;

-- ─── Row Level Security ─────────────────────────────────────────────────────
-- Webhooks/queue use the service role (bypasses RLS). Staff use their own session,
-- and every staff policy requires a row in style_mantra.staff, not just a login.
alter table style_mantra.staff            enable row level security;
alter table style_mantra.products         enable row level security;
alter table style_mantra.variants         enable row level security;
alter table style_mantra.customers        enable row level security;
alter table style_mantra.orders           enable row level security;
alter table style_mantra.broadcasts       enable row level security;
alter table style_mantra.message_queue    enable row level security;
alter table style_mantra.message_log      enable row level security;
alter table style_mantra.webhook_events   enable row level security;  -- service role only: no policies
alter table style_mantra.inbound_messages enable row level security;

create policy staff_read_self on style_mantra.staff
  for select to authenticated using (user_id = (select auth.uid()));
create policy staff_owner_read_all on style_mantra.staff
  for select to authenticated using ((select style_mantra.is_owner()));

create policy products_public_read on style_mantra.products
  for select to anon, authenticated using (active);
create policy products_staff_all on style_mantra.products
  for all to authenticated using ((select style_mantra.is_staff())) with check ((select style_mantra.is_staff()));

create policy variants_public_read on style_mantra.variants
  for select to anon, authenticated
  using (exists (select 1 from style_mantra.products p where p.id = product_id and p.active));
create policy variants_staff_all on style_mantra.variants
  for all to authenticated using ((select style_mantra.is_staff())) with check ((select style_mantra.is_staff()));

create policy customers_staff_all on style_mantra.customers
  for all to authenticated using ((select style_mantra.is_staff())) with check ((select style_mantra.is_staff()));
create policy orders_staff_all on style_mantra.orders
  for all to authenticated using ((select style_mantra.is_staff())) with check ((select style_mantra.is_staff()));
create policy broadcasts_staff_all on style_mantra.broadcasts
  for all to authenticated using ((select style_mantra.is_staff())) with check ((select style_mantra.is_staff()));
create policy message_queue_staff_read on style_mantra.message_queue
  for select to authenticated using ((select style_mantra.is_staff()));
create policy message_log_staff_read on style_mantra.message_log
  for select to authenticated using ((select style_mantra.is_staff()));
create policy inbound_messages_staff_read on style_mantra.inbound_messages
  for select to authenticated using ((select style_mantra.is_staff()));

-- ─── Storage: our own bucket ────────────────────────────────────────────────
-- No "on conflict": if a bucket with this id already exists it isn't ours, so fail.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('style-mantra-products', 'style-mantra-products', true, 8388608, array['image/jpeg', 'image/png']);

-- Policy names are global on storage.objects (shared with Eastern Threads), so prefix them.
-- Public bucket: photos are readable by URL without a SELECT policy, so there is none (no listing).
create policy style_mantra_products_staff_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'style-mantra-products' and (select style_mantra.is_staff()));
create policy style_mantra_products_staff_update on storage.objects
  for update to authenticated
  using (bucket_id = 'style-mantra-products' and (select style_mantra.is_staff()))
  with check (bucket_id = 'style-mantra-products' and (select style_mantra.is_staff()));
create policy style_mantra_products_staff_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'style-mantra-products' and (select style_mantra.is_staff()));

commit;
