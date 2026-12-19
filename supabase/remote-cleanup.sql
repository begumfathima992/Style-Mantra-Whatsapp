-- Removes what the OLD (wrong) Style Mantra migrations left in the shared project's `public`
-- schema on 2026-12-14. Run in the SQL Editor, ONE PART AT A TIME, only after explicit OK.
--
-- Safety design:
--   * Each part is one transaction. Guards run first; if any guard fails nothing is changed.
--   * A function is only dropped if its body is byte-for-byte the one our old migration wrote (md5).
--   * A table is only dropped if it has exactly our columns and zero rows.
--   * Plain DROP: no CASCADE, no IF EXISTS. If anything of Eastern Threads' depends on an object
--     (a column default, a column type, a foreign key, a policy), Postgres refuses and the whole
--     part rolls back.
--   * Never touched: public.products, public.variants, public.touch_updated_at(), the
--     products_touch trigger, any other Eastern Threads object, auth.users, schema style_mantra.
--   Tested locally against a replica of the state reported by remote-diagnostic.sql
--   (scripts/test-remote-cleanup.sh).

-- ════════════════════════════════════════════════════════════════════════════
-- PART A: queue/broadcast tables, stock/queue functions, enums, sequences.
-- Nothing of Eastern Threads' uses these (remote-diagnostic.sql sections 4/5, confirm with
-- remote-diagnostic-2.sql sections A/B/E before running).
-- ════════════════════════════════════════════════════════════════════════════
begin;

do $$
declare
  fn record;
  t record;
  has_rows boolean;
begin
  -- functions: exact bodies from our old migration
  for fn in select * from (values
      ('hold_stock',           'jsonb',                     '6b3eb933c69bf2b3a45826015503c821'),
      ('mark_order_paid',      'uuid, uuid, jsonb, text',   '75113415778a32949ec7f6aaae32b80f'),
      ('cancel_pending_order', 'uuid',                      'c8e009c3b7ab736266c64861f6595879'),
      ('claim_message_jobs',   'integer, boolean',          '90761e64141e2e5158f5062b4561c58d')) f(name, args, md5)
  loop
    if (select md5(p.prosrc) from pg_proc p
         where p.oid = to_regprocedure('public.' || fn.name || '(' || fn.args || ')')) is distinct from fn.md5 then
      raise exception 'ABORT: public.%(%) is missing or not byte-for-byte ours', fn.name, fn.args;
    end if;
  end loop;

  -- tables: exactly our columns, and empty
  for t in select * from (values
      ('broadcasts',       'id,template,product_ids,status,for_date,created_by,queued_at,created_at'),
      ('message_queue',    'id,customer_id,template,kind,params,status,attempts,max_attempts,next_attempt_at,locked_at,last_error,idempotency_key,broadcast_id,order_id,wa_message_id,created_at,sent_at'),
      ('webhook_events',   'source,event_id,received_at'),
      ('inbound_messages', 'id,customer_id,wa_message_id,type,body,received_at')) x(name, cols)
  loop
    if (select string_agg(a.attname, ',' order by a.attnum) from pg_attribute a
         where a.attrelid = to_regclass('public.' || t.name) and a.attnum > 0 and not a.attisdropped) is distinct from t.cols then
      raise exception 'ABORT: public.% is missing or does not have exactly our columns', t.name;
    end if;
    execute format('select exists (select 1 from public.%I)', t.name) into has_rows;
    if has_rows then
      raise exception 'ABORT: public.% is not empty', t.name;
    end if;
  end loop;
end $$;

-- functions first (claim_message_jobs returns setof message_queue)
drop function public.claim_message_jobs(integer, boolean);
drop function public.hold_stock(jsonb);
drop function public.mark_order_paid(uuid, uuid, jsonb, text);
drop function public.cancel_pending_order(uuid);

-- tables (their own RLS policies go with them)
drop table public.message_queue;
drop table public.inbound_messages;
drop table public.webhook_events;
drop table public.broadcasts;

-- enums + sequences: refused by Postgres if any Eastern Threads column uses them
drop type public.job_status;
drop type public.broadcast_status;
drop type public.order_status;
drop type public.fulfilment_type;
drop type public.product_category;
drop sequence public.product_code_seq;
drop sequence public.order_code_seq;

commit;

-- ════════════════════════════════════════════════════════════════════════════
-- PART B: public.staff, public.is_staff(), the 4 product_images_* storage policies.
-- DO NOT RUN until:
--   1. remote-diagnostic-2.sql section A says is_staff is an exact match, and sections B/C/E show
--      nothing of Eastern Threads' uses is_staff / staff, AND
--   2. Eastern Threads confirm they never had their own public.is_staff() (if they did, ours replaced
--      it on 2026-12-14: they must restore their version from their own migrations instead), AND
--   3. the 2 files in product-images are confirmed NOT theirs (section G).
-- The bucket itself is removed afterwards through the Storage API (empty buckets only), not SQL.
-- ════════════════════════════════════════════════════════════════════════════
begin;

do $$
begin
  if (select md5(p.prosrc) from pg_proc p where p.oid = to_regprocedure('public.is_staff()'))
       is distinct from '3c9fbadcff11e1ac1d58cc832a4c624a' then
    raise exception 'ABORT: public.is_staff() is missing or not byte-for-byte ours';
  end if;
  if (select string_agg(a.attname, ',' order by a.attnum) from pg_attribute a
       where a.attrelid = to_regclass('public.staff') and a.attnum > 0 and not a.attisdropped) is distinct from 'user_id,name,created_at' then
    raise exception 'ABORT: public.staff does not have exactly our columns';
  end if;
  if exists (select 1 from public.staff) then
    raise exception 'ABORT: public.staff is not empty';
  end if;
  -- no function other than is_staff itself may mention it (sql/plpgsql bodies are not dependency-tracked)
  -- (style_mantra.is_staff() is the NEW function and doesn't count)
  if exists (select 1 from pg_proc p where regexp_replace(p.prosrc, 'style_mantra\.is_staff\(\)(\s+AS\s+is_staff)?', '', 'gi') ~* '\mis_staff\M' and p.proname <> 'is_staff'
               and p.pronamespace not in ('style_mantra'::regnamespace, 'pg_catalog'::regnamespace)) then
    raise exception 'ABORT: some other function calls is_staff()';
  end if;
  if exists (select 1 from pg_proc p where p.prosrc ~* '\mpublic\.staff\M|\mfrom\s+staff\M' and p.proname <> 'is_staff'
               and p.pronamespace = 'public'::regnamespace) then
    raise exception 'ABORT: some other public function reads the staff table';
  end if;
  if exists (select 1 from pg_policies
              where (   regexp_replace(coalesce(qual, ''),       'style_mantra\.is_staff\(\)(\s+AS\s+is_staff)?', '', 'gi') ~* '\mis_staff\M'
                     or regexp_replace(coalesce(with_check, ''), 'style_mantra\.is_staff\(\)(\s+AS\s+is_staff)?', '', 'gi') ~* '\mis_staff\M')
               and schemaname <> 'style_mantra'
               and policyname not in ('product_images_public_read', 'product_images_staff_write',
                                      'product_images_staff_update', 'product_images_staff_delete', 'staff_read_self')) then
    raise exception 'ABORT: a policy other than ours uses is_staff()';
  end if;
end $$;

drop policy product_images_public_read  on storage.objects;
drop policy product_images_staff_write  on storage.objects;
drop policy product_images_staff_update on storage.objects;
drop policy product_images_staff_delete on storage.objects;
drop function public.is_staff();       -- refused if any remaining policy still uses it
drop table public.staff;                -- staff_read_self goes with it

commit;

-- After PART B, if section G confirmed the 2 files are not Eastern Threads': delete the files and the
-- empty bucket through the Storage API (Dashboard → Storage → product-images → delete files, then
-- delete bucket). SQL deletes on storage tables are blocked by Supabase on purpose.
