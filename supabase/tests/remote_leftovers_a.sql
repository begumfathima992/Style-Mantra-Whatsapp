-- LOCAL TEST ONLY. Replica of what remote-diagnostic.sql reported on the shared project (2026-12-18).
-- Part A leftovers: our old queue/broadcast tables, stock/queue functions, enums, sequences.
begin;
-- on the remote, orders existed when these were created (and was dropped later)
set local check_function_bodies = off;

create sequence public.product_code_seq start 101;
create sequence public.order_code_seq start 1001;
create type public.product_category as enum ('party', 'bridal', 'everyday', 'eid', 'sale');
create type public.order_status as enum ('pending', 'paid', 'ready', 'collected', 'shipped', 'cancelled');
create type public.fulfilment_type as enum ('collect', 'delivery');
create type public.broadcast_status as enum ('draft', 'queued', 'sending', 'done', 'cancelled');
create type public.job_status as enum ('queued', 'sending', 'sent', 'failed', 'skipped');
create table public.broadcasts (
  id uuid primary key default gen_random_uuid(), template text not null default 'new_arrival',
  product_ids uuid[] not null default '{}', status public.broadcast_status not null default 'draft',
  for_date date not null default (now() at time zone 'Europe/London')::date,
  created_by uuid references auth.users(id), queued_at timestamptz, created_at timestamptz not null default now());
create table public.message_queue (
  id uuid primary key default gen_random_uuid(), customer_id uuid not null, template text not null,
  kind text not null check (kind in ('marketing', 'utility')), params jsonb not null default '{}',
  status public.job_status not null default 'queued', attempts integer not null default 0, max_attempts integer not null default 5,
  next_attempt_at timestamptz not null default now(), locked_at timestamptz, last_error text,
  idempotency_key text not null unique, broadcast_id uuid references public.broadcasts(id) on delete set null,
  order_id uuid, wa_message_id text, created_at timestamptz not null default now(), sent_at timestamptz);
create table public.webhook_events (source text not null, event_id text not null, received_at timestamptz not null default now(), primary key (source, event_id));
create table public.inbound_messages (id uuid primary key default gen_random_uuid(), customer_id uuid, wa_message_id text unique not null, type text not null, body text, received_at timestamptz not null default now());
alter table public.broadcasts enable row level security;
alter table public.message_queue enable row level security;
alter table public.webhook_events enable row level security;
alter table public.inbound_messages enable row level security;
create policy broadcasts_staff on public.broadcasts for all using (is_staff()) with check (is_staff());
create policy queue_staff_read on public.message_queue for select using (is_staff());
create policy inbound_staff on public.inbound_messages for select using (is_staff());
create function public.hold_stock(items jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare line jsonb; v variants%rowtype;
begin
  for line in select * from jsonb_array_elements(items) order by (value->>'variant_id') loop
    select * into v from variants where id = (line->>'variant_id')::uuid for update;
    if not found then raise exception 'variant_not_found:%', line->>'variant_id'; end if;
    if v.stock - v.reserved < (line->>'qty')::int then
      raise exception 'out_of_stock:%', v.id using errcode = 'P0001';
    end if;
    update variants set reserved = reserved + (line->>'qty')::int where id = v.id;
  end loop;
end $$;
create function public.mark_order_paid(
  p_order_id uuid, p_customer_id uuid, p_address jsonb, p_payment_intent text
) returns boolean
language plpgsql security definer set search_path = public as $$
declare o orders%rowtype; line jsonb;
begin
  select * into o from orders where id = p_order_id for update;
  if not found or o.status <> 'pending' then return false; end if;
  for line in select * from jsonb_array_elements(o.items) loop
    update variants
       set stock = greatest(stock - (line->>'qty')::int, 0),
           reserved = greatest(reserved - (line->>'qty')::int, 0)
     where id = (line->>'variant_id')::uuid;
  end loop;
  update orders set status = 'paid', paid_at = now(),
         customer_id = coalesce(p_customer_id, customer_id),
         address = coalesce(p_address, address),
         stripe_payment_intent = p_payment_intent
   where id = p_order_id;
  return true;
end $$;
create function public.cancel_pending_order(p_order_id uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare o orders%rowtype; line jsonb;
begin
  select * into o from orders where id = p_order_id for update;
  if not found or o.status <> 'pending' then return false; end if;
  for line in select * from jsonb_array_elements(o.items) loop
    update variants set reserved = greatest(reserved - (line->>'qty')::int, 0)
     where id = (line->>'variant_id')::uuid;
  end loop;
  update orders set status = 'cancelled' where id = p_order_id;
  return true;
end $$;
create function public.claim_message_jobs(p_limit int, p_include_marketing boolean default true)
returns setof message_queue
language plpgsql security definer set search_path = public as $$
begin
  -- recover jobs stuck in 'sending' (worker crashed) after 5 minutes
  update message_queue set status = 'queued', locked_at = null
   where status = 'sending' and locked_at < now() - interval '5 minutes';

  return query
  update message_queue q set status = 'sending', locked_at = now(), attempts = q.attempts + 1
   where q.id in (
     select id from message_queue
      where status = 'queued' and next_attempt_at <= now()
        and (p_include_marketing or kind = 'utility')
      order by (kind = 'utility') desc, next_attempt_at
      limit p_limit
      for update skip locked)
  returning q.*;
end $$;
commit;
