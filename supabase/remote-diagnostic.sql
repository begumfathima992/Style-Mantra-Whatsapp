-- READ-ONLY. Shows what the old Style Mantra migrations (which wrongly targeted `public`)
-- did to the shared project. Run in the Supabase SQL Editor and send back the result.
-- Contains only SELECTs: changes nothing.

with
our_names as (
  select unnest(array[
    'staff','products','variants','customers','orders','broadcasts','message_queue',
    'message_log','webhook_events','inbound_messages','broadcast_stats',
    'product_code_seq','order_code_seq']) as name
),
our_types as (
  select unnest(array['product_category','order_status','fulfilment_type','broadcast_status','job_status']) as name
),
our_funcs as (
  select unnest(array['is_staff','touch_updated_at','hold_stock','create_pending_order',
    'mark_order_paid','cancel_pending_order','claim_message_jobs']) as name
),
our_policies as (
  select unnest(array['staff_read_self','products_public_read','products_staff_all','variants_public_read',
    'variants_staff_all','customers_staff','orders_staff','broadcasts_staff','queue_staff_read',
    'log_staff_read','inbound_staff','product_images_public_read','product_images_staff_write',
    'product_images_staff_update','product_images_staff_delete']) as name
)
-- 1. relations (tables, views, sequences) with our names
select 1 as sort, 'relation' as kind, c.relname as name,
       case c.relkind when 'r' then 'table' when 'v' then 'view' when 'S' then 'sequence' else c.relkind::text end
       || ' | rls=' || c.relrowsecurity
       || ' | columns: ' || coalesce((select string_agg(a.attname, ',' order by a.attnum) from pg_attribute a
                                       where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped), '') as detail
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relname in (select name from our_names)

union all
-- 2. enum types with our names
select 2, 'type', t.typname, 'values: ' || (select string_agg(e.enumlabel, ',' order by e.enumsortorder) from pg_enum e where e.enumtypid = t.oid)
from pg_type t join pg_namespace n on n.oid = t.typnamespace
where n.nspname = 'public' and t.typname in (select name from our_types)

union all
-- 3. functions with our names + their current body (to see if Eastern Threads' versions were replaced)
select 3, 'function', p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')',
       'security_definer=' || p.prosecdef || ' | body: ' || regexp_replace(p.prosrc, '\s+', ' ', 'g')
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname in (select name from our_funcs)

union all
-- 4. which Eastern Threads policies depend on is_staff() (they break if is_staff was replaced)
select 4, 'policy using is_staff', pol.schemaname || '.' || pol.tablename || ' :: ' || pol.policyname,
       coalesce(pol.qual, '') || ' | check: ' || coalesce(pol.with_check, '')
from pg_policies pol
where (pol.qual ilike '%is_staff%' or pol.with_check ilike '%is_staff%')
  and pol.schemaname <> 'style_mantra'

union all
-- 5. policies with our names, on any table (incl. Eastern Threads' products/variants and storage.objects)
select 5, 'policy (our name)', pol.schemaname || '.' || pol.tablename || ' :: ' || pol.policyname,
       pol.cmd || ' to ' || array_to_string(pol.roles, ',') || ' | using: ' || coalesce(pol.qual, '') || ' | check: ' || coalesce(pol.with_check, '')
from pg_policies pol
where pol.policyname in (select name from our_policies) and pol.schemaname <> 'style_mantra'

union all
-- 6. triggers with our names
select 6, 'trigger', tg.tgname, 'on ' || tg.tgrelid::regclass::text
from pg_trigger tg
where tg.tgname in ('products_touch', 'orders_touch', 'mlog_touch') and not tg.tgisinternal
  and tg.tgrelid::regclass::text not like 'style_mantra.%'

union all
-- 7. current API privileges on Eastern Threads' products/variants (our grants migration added some)
select 7, 'privilege', tp.table_name || ' -> ' || tp.grantee, string_agg(tp.privilege_type, ',' order by tp.privilege_type)
from information_schema.table_privileges tp
where tp.table_schema = 'public' and tp.table_name in ('products', 'variants') and tp.grantee in ('anon', 'authenticated')
group by tp.table_name, tp.grantee

union all
-- 8. storage bucket + object count
select 8, 'bucket', b.id, 'public=' || b.public || ' | created=' || b.created_at || ' | objects=' || (select count(*) from storage.objects o where o.bucket_id = b.id)
from storage.buckets b
where b.id in ('product-images', 'style-mantra-products')

union all
-- 9. rows in tables that are ours (to know nothing real is lost on cleanup)
select 9, 'row count', 'public.staff', (select count(*)::text from public.staff)
where to_regclass('public.staff') is not null
  and (select count(*) from pg_attribute where attrelid = 'public.staff'::regclass and attnum > 0 and not attisdropped) = 3

order by 1, 3;
