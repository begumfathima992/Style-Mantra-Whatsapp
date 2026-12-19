-- LOCAL TEST ONLY (run by scripts/test-shared-project.sh after the fixture + our migrations).
-- Checks RLS, grants, staff membership, stock functions and storage, impersonating each role.
\set ON_ERROR_STOP on
\set QUIET on

-- Users: one of ours (owner), one from the other shop (already in public.staff only).
insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data, confirmation_token, recovery_token, email_change_token_new, email_change)
values ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
        'sm-owner@example.test', crypt('sm-password', gen_salt('bf')), now(), now(), now(), '{"provider":"email","providers":["email"]}', '{}', '', '', '', '');
insert into style_mantra.staff (user_id, role, name) values ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'owner', 'SM owner');

-- ── service_role: server-side flows
begin;
set local role service_role;
insert into style_mantra.products (name, price_pence, active) values ('Live dress', 6500, true), ('Draft dress', 4000, false);
insert into style_mantra.variants (product_id, size, stock) select id, 'M', 2 from style_mantra.products;
insert into style_mantra.customers (phone_e164, name, opted_in) values ('+447700900123', 'Aisha', true);
do $$
declare o style_mantra.orders; v uuid;
begin
  select id into v from style_mantra.variants where product_id = (select id from style_mantra.products where name = 'Live dress');
  o := style_mantra.create_pending_order(jsonb_build_array(jsonb_build_object('variant_id', v, 'qty', 2)), 13000, 'collect', null, 'test', null);
  assert o.code = 'SM-1001', 'order code ' || o.code;
  assert (select reserved from style_mantra.variants where id = v) = 2, 'hold';
  begin
    perform style_mantra.create_pending_order(jsonb_build_array(jsonb_build_object('variant_id', v, 'qty', 1)), 6500, 'collect', null, null, null);
    raise exception 'oversold';
  exception when sqlstate 'P0001' then null; end;
  assert style_mantra.mark_order_paid(o.id, null, null, 'pi_1'), 'paid';
  assert not style_mantra.mark_order_paid(o.id, null, null, 'pi_1'), 'paid twice';
  assert (select stock || '/' || reserved from style_mantra.variants where id = v) = '0/0', 'stock after paid';
  assert not style_mantra.cancel_pending_order(o.id), 'cancelled a paid order';
  perform style_mantra.claim_message_jobs(5, true);
  assert (select code from style_mantra.products where name = 'Live dress') = 'SM-101', 'product code';
end $$;
commit;
\echo   service_role: orders, stock hold/pay/cancel, queue claim ... ok

-- ── anon: public shop only
begin;
set local role anon;
do $$
begin
  assert (select count(*) from style_mantra.products) = 1, 'anon sees drafts';
  assert (select count(*) from style_mantra.variants) = 1, 'anon sees draft variants';
  begin perform 1 from style_mantra.customers; raise exception 'anon read customers';
  exception when insufficient_privilege then null; end;
  begin perform 1 from style_mantra.orders; raise exception 'anon read orders';
  exception when insufficient_privilege then null; end;
  begin perform style_mantra.claim_message_jobs(1, true); raise exception 'anon ran claim_message_jobs';
  exception when insufficient_privilege then null; end;
  begin perform style_mantra.cancel_pending_order(gen_random_uuid()); raise exception 'anon ran cancel_pending_order';
  exception when insufficient_privilege then null; end;
  begin insert into style_mantra.products (name, price_pence) values ('x', 1); raise exception 'anon inserted';
  exception when insufficient_privilege then null; end;
end $$;
rollback;
\echo   anon: active products only; customers/orders/functions/inserts denied ... ok

-- ── signed in, but NOT Style Mantra staff (the other shop's staff member)
begin;
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated"}';
do $$
begin
  assert not style_mantra.is_staff(), 'other shop user counted as our staff';
  assert (select count(*) from style_mantra.products) = 1, 'non-staff sees drafts';
  assert (select count(*) from style_mantra.customers) = 0, 'non-staff sees customers';
  assert (select count(*) from style_mantra.orders) = 0, 'non-staff sees orders';
  assert (select count(*) from style_mantra.staff) = 0, 'non-staff sees staff list';
  assert (select count(*) from style_mantra.message_queue) = 0, 'non-staff sees queue';
  begin insert into style_mantra.products (name, price_pence) values ('hack', 1); raise exception 'non-staff inserted product';
  exception when insufficient_privilege then null; end;   -- RLS violation = 42501
  update style_mantra.orders set status = 'cancelled';
  assert (select count(*) from style_mantra.orders where status = 'cancelled') = 0, 'non-staff updated orders';
  begin insert into storage.objects (bucket_id, name) values ('style-mantra-products', 'x.jpg'); raise exception 'non-staff uploaded';
  exception when insufficient_privilege then null; end;
  -- and their own shop still works exactly as before
  assert public.is_staff(), 'other shop is_staff() broken';
  assert (select count(*) from public.products) = 1, 'other shop products broken';
end $$;
rollback;
\echo   signed-in non-staff: no admin data, no writes, no uploads; their own shop unaffected ... ok

-- ── Style Mantra staff (owner)
begin;
set local role authenticated;
set local request.jwt.claims = '{"sub":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","role":"authenticated"}';
do $$
declare p uuid; before timestamptz;
begin
  assert style_mantra.is_staff() and style_mantra.is_owner(), 'staff check';
  assert (select count(*) from style_mantra.products) = 2, 'staff sees drafts';
  assert (select count(*) from style_mantra.customers) = 1, 'staff sees customers';
  assert (select count(*) from style_mantra.orders) = 1, 'staff sees orders';
  assert (select count(*) from style_mantra.staff) = 1, 'owner sees staff';
  insert into style_mantra.products (name, price_pence) values ('Staff made', 2500) returning id into p;
  assert (select code from style_mantra.products where id = p) ~ '^SM-1[0-9]{2}$', 'staff product code';  -- rejected inserts above burn sequence values
  select updated_at into before from style_mantra.products where id = p;
  perform pg_sleep(0.01);
  update style_mantra.products set price_pence = 2600 where id = p;
  assert (select updated_at from style_mantra.products where id = p) >= before, 'updated_at trigger';
  update style_mantra.orders set status = 'ready' where status = 'paid';
  assert (select count(*) from style_mantra.orders where status = 'ready') = 1, 'staff status update';
  assert (select count(*) from style_mantra.broadcast_stats) = 0, 'stats view';
  insert into storage.objects (bucket_id, name) values ('style-mantra-products', 'products/test.jpg');
  begin insert into storage.objects (bucket_id, name) values ('eastern-threads-images', 'y.jpg'); raise exception 'our staff wrote to other bucket';
  exception when insufficient_privilege then null; end;
  begin perform style_mantra.claim_message_jobs(1, true); raise exception 'staff ran claim_message_jobs';
  exception when insufficient_privilege then null; end;
  assert not public.is_staff(), 'our staff counted as other shop staff';
end $$;
rollback;
\echo   Style Mantra staff: full admin access in style_mantra, own bucket only, nothing in the other shop ... ok

-- clean up test rows so the local DB is usable by the app
delete from style_mantra.staff where user_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
delete from auth.users where id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
