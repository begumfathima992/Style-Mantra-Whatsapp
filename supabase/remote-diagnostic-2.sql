-- READ-ONLY follow-up. Run in the Supabase SQL Editor and send back the result. Contains only SELECTs.
-- Answers: are the leftover functions byte-for-byte ours? Does anything of Eastern Threads' depend on
-- our leftovers? Whose are the 2 files in product-images? Is the new install's namespace free?

with
our_tables(name) as (values ('staff'), ('broadcasts'), ('message_queue'), ('webhook_events'), ('inbound_messages')),
our_types(name)  as (values ('product_category'), ('order_status'), ('fulfilment_type'), ('broadcast_status'), ('job_status')),
our_seqs(name)   as (values ('product_code_seq'), ('order_code_seq')),
-- md5(prosrc) of the bodies in our old public-schema migration (computed from that file)
our_fn(name, md5) as (values
  ('is_staff',             '3c9fbadcff11e1ac1d58cc832a4c624a'),
  ('hold_stock',           '6b3eb933c69bf2b3a45826015503c821'),
  ('mark_order_paid',      '75113415778a32949ec7f6aaae32b80f'),
  ('cancel_pending_order', 'c8e009c3b7ab736266c64861f6595879'),
  ('claim_message_jobs',   '90761e64141e2e5158f5062b4561c58d'),
  ('touch_updated_at',     '7eb7a124693fea28124edfd2e7860d87')),
their_fns as (  -- every function in public that is NOT one of our 5 leftovers
  select p.oid, p.proname, p.prosrc from pg_proc p
  where p.pronamespace = 'public'::regnamespace
    and p.proname not in ('is_staff', 'hold_stock', 'mark_order_paid', 'cancel_pending_order', 'claim_message_jobs')
)

-- A. are the leftover functions exactly ours?
select 'A fn identical to ours?' as check, p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as item,
       case when md5(p.prosrc) = f.md5 then 'YES: exact match' else 'NO: body differs (not ours / changed)' end as result
from pg_proc p join our_fn f on f.name = p.proname
where p.pronamespace = 'public'::regnamespace

union all
-- B. Eastern Threads functions whose code mentions is_staff or any of our leftover names
select 'B their code uses our names', t.proname,
       'mentions: ' || concat_ws(', ',
         case when t.prosrc ~* '\mis_staff\M' then 'is_staff' end,
         case when t.prosrc ~* '\m(staff)\M' then 'staff' end,
         case when t.prosrc ~* '\m(broadcasts|message_queue|webhook_events|inbound_messages)\M' then 'queue/broadcast tables' end,
         case when t.prosrc ~* '\m(product_code_seq|order_code_seq)\M' then 'our sequences' end,
         case when t.prosrc ~* '\m(product_category|order_status|fulfilment_type|broadcast_status|job_status)\M' then 'our enums' end,
         case when t.prosrc ~* 'product-images' then 'product-images bucket' end)
from their_fns t
where t.prosrc ~* '\mis_staff\M|\mstaff\M|\m(broadcasts|message_queue|webhook_events|inbound_messages|product_code_seq|order_code_seq|product_category|order_status|fulfilment_type|broadcast_status|job_status)\M|product-images'

union all
-- C. views (any schema except ours) that mention our names
select 'C view uses our names', v.schemaname || '.' || v.viewname, left(regexp_replace(v.definition, '\s+', ' ', 'g'), 200)
from pg_views v
where v.schemaname not in ('pg_catalog', 'information_schema', 'style_mantra')
  and v.definition ~* '\mis_staff\M|\m(broadcasts|message_queue|webhook_events|inbound_messages|product_code_seq|order_code_seq)\M'

union all
-- D. triggers named *_touch or calling touch_updated_at (is products_touch theirs?)
select 'D trigger', tg.tgname || ' on ' || tg.tgrelid::regclass::text, 'calls ' || tg.tgfoid::regproc::text
from pg_trigger tg
where not tg.tgisinternal and (tg.tgname like '%touch%' or tg.tgfoid::regproc::text like '%touch_updated_at%')

union all
-- E. anything (column defaults / column types / foreign keys) that depends on our leftover objects
select 'E depends on our object', dep.classid::regclass::text || ' ' ||
       coalesce((select c.conrelid::regclass::text || '.' || c.conname from pg_constraint c where dep.classid = 'pg_constraint'::regclass and c.oid = dep.objid),
                (select a.adrelid::regclass::text || ' default' from pg_attrdef a where dep.classid = 'pg_attrdef'::regclass and a.oid = dep.objid),
                (select r.ev_class::regclass::text || ' (view)' from pg_rewrite r where dep.classid = 'pg_rewrite'::regclass and r.oid = dep.objid),
                (select pol.polrelid::regclass::text || ' policy ' || pol.polname from pg_policy pol where dep.classid = 'pg_policy'::regclass and pol.oid = dep.objid),
                (select c2.oid::regclass::text from pg_class c2 where dep.classid = 'pg_class'::regclass and c2.oid = dep.objid),
                dep.objid::text),
       'needs ' || dep.refclassid::regclass::text || ' ' ||
       coalesce((select n.nspname || '.' || c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where dep.refclassid = 'pg_class'::regclass and c.oid = dep.refobjid),
                (select t.typname from pg_type t where dep.refclassid = 'pg_type'::regclass and t.oid = dep.refobjid),
                (select p.proname from pg_proc p where dep.refclassid = 'pg_proc'::regclass and p.oid = dep.refobjid),
                dep.refobjid::text)
from pg_depend dep
where dep.deptype = 'n'
  and (   (dep.refclassid = 'pg_class'::regclass and dep.refobjid in (
             select c.oid from pg_class c where c.relnamespace = 'public'::regnamespace
              and (c.relname in (select name from our_tables) or c.relname in (select name from our_seqs))))
       or (dep.refclassid = 'pg_type'::regclass and dep.refobjid in (
             select t.oid from pg_type t where t.typnamespace = 'public'::regnamespace and t.typname in (select name from our_types)))
       or (dep.refclassid = 'pg_proc'::regclass and dep.refobjid in (
             select p.oid from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'is_staff')))

union all
-- F. row counts in our leftover tables (cleanup only drops empty ones)
select 'F rows', 'public.' || r.name, r.n::text from (
  select 'staff' as name, (select count(*) from public.staff) as n union all
  select 'broadcasts', (select count(*) from public.broadcasts) union all
  select 'message_queue', (select count(*) from public.message_queue) union all
  select 'webhook_events', (select count(*) from public.webhook_events) union all
  select 'inbound_messages', (select count(*) from public.inbound_messages)) r

union all
-- G. the files in product-images: who uploaded them, when, what
select 'G file in product-images', o.name,
       'uploaded ' || o.created_at || ' | owner ' || coalesce(o.owner_id::text, o.owner::text, 'none (service role / SQL)')
       || ' | ' || coalesce(o.metadata->>'mimetype', '?') || ' ' || coalesce(o.metadata->>'size', '?') || ' bytes'
       || ' | owner is Eastern Threads staff/profile? ' ||
       case when coalesce(o.owner_id, o.owner::text) is null then 'n/a'
            when to_regclass('public.profiles') is not null
             and exists (select 1 from public.profiles p where p::text like '%' || coalesce(o.owner_id, o.owner::text) || '%') then 'YES (in public.profiles)'
            else 'not in public.profiles' end
from storage.objects o
where o.bucket_id = 'product-images'

union all
-- H. is the new install's namespace free?
select 'H new install free?', 'schema style_mantra',
       case when exists (select 1 from pg_namespace where nspname = 'style_mantra') then 'EXISTS already' else 'free' end
union all
select 'H new install free?', 'bucket style-mantra-products',
       case when exists (select 1 from storage.buckets where id = 'style-mantra-products') then 'EXISTS already' else 'free' end
union all
select 'H new install free?', 'storage policies style_mantra_products_*',
       (select count(*)::text || ' exist' from pg_policies where schemaname = 'storage' and policyname like 'style\_mantra\_%')

union all
-- I. extensions, for the cron step
select 'I extension', e.extname, 'version ' || e.extversion from pg_extension e where e.extname in ('pg_cron', 'pg_net', 'supabase_vault')

order by 1, 2;
