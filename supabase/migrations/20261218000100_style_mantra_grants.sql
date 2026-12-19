-- Style Mantra — API privileges for schema style_mantra ONLY.
-- Grants are the outer gate; RLS policies (previous migration) decide which rows.
-- Nothing here mentions `public` or any other schema.

begin;

grant usage on schema style_mantra to anon, authenticated, service_role;

-- ── service_role: server code (webhooks, send queue, seed). Bypasses RLS.
grant select, insert, update, delete on all tables in schema style_mantra to service_role;
grant usage, select on all sequences in schema style_mantra to service_role;
grant execute on function
  style_mantra.is_staff(),
  style_mantra.is_owner(),
  style_mantra.hold_stock(jsonb),
  style_mantra.create_pending_order(jsonb, int, style_mantra.fulfilment_type, uuid, text, uuid),
  style_mantra.mark_order_paid(uuid, uuid, jsonb, text),
  style_mantra.cancel_pending_order(uuid),
  style_mantra.claim_message_jobs(int, boolean)
  to service_role;

-- ── anon: the public shop. Reads live products + their sizes (RLS: active only).
grant select on style_mantra.products, style_mantra.variants to anon;

-- ── authenticated: anyone signed in to the SHARED auth. RLS only lets rows through
--    for users in style_mantra.staff; everyone else sees what anon sees.
grant select, insert, update, delete on
  style_mantra.products, style_mantra.variants, style_mantra.customers,
  style_mantra.orders, style_mantra.broadcasts
  to authenticated;
grant select on
  style_mantra.staff, style_mantra.message_queue, style_mantra.message_log,
  style_mantra.inbound_messages, style_mantra.broadcast_stats
  to authenticated;
grant usage on sequence style_mantra.product_code_seq to authenticated;  -- staff creating products
-- the staff policies (and the storage upload policy) call these
grant execute on function style_mantra.is_staff(), style_mantra.is_owner() to authenticated;

commit;
