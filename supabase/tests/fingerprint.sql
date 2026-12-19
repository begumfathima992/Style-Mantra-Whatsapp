-- Fingerprint of everything Style Mantra must never change: schemas public + auth + storage
-- (excluding only our own prefixed storage policies and our own bucket row).
select md5(string_agg(line, E'\n' order by line)) as fingerprint, count(*) as items
from (
  select 'rel|' || n.nspname || '.' || c.relname || '|' || c.relkind::text || '|rls=' || c.relrowsecurity || '|acl=' || coalesce(c.relacl::text, '')
  from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public', 'auth', 'storage')
  union all
  select 'col|' || n.nspname || '.' || c.relname || '.' || a.attname || '|' || format_type(a.atttypid, a.atttypmod) || '|' || a.attnotnull
  from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
  where n.nspname in ('public', 'auth', 'storage') and a.attnum > 0 and not a.attisdropped
  union all
  select 'fn|' || n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')|' || md5(p.prosrc)
         || '|secdef=' || p.prosecdef || '|cfg=' || coalesce(p.proconfig::text, '') || '|acl=' || coalesce(p.proacl::text, '')
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'auth', 'storage')
  union all
  select 'pol|' || schemaname || '.' || tablename || '.' || policyname || '|' || cmd || '|' || roles::text || '|' || coalesce(qual, '') || '|' || coalesce(with_check, '')
  from pg_policies where schemaname in ('public', 'auth', 'storage') and policyname not like 'style\_mantra\_%'
  union all
  select 'trg|' || tgrelid::regclass::text || '.' || tgname || '|' || tgenabled::text
  from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
  where n.nspname in ('public', 'auth', 'storage') and not t.tgisinternal
  union all
  select 'type|' || n.nspname || '.' || t.typname from pg_type t join pg_namespace n on n.oid = t.typnamespace
  where n.nspname in ('public', 'auth', 'storage')
  union all
  select 'nsp|' || nspname || '|acl=' || coalesce(nspacl::text, '') from pg_namespace where nspname in ('public', 'auth', 'storage')
  union all
  select 'bucket|' || id || '|' || public || '|' || coalesce(allowed_mime_types::text, '') from storage.buckets where id <> 'style-mantra-products'
  union all
  select 'user|' || id || '|' || coalesce(email, '') || '|' || coalesce(encrypted_password, '') || '|' || coalesce(raw_app_meta_data::text, '') || '|' || updated_at
  from auth.users
  union all
  select 'row|public.products|' || md5(string_agg(p::text, ',' order by p.id)) from public.products p
  union all
  select 'defacl|' || defaclrole::regrole || '|' || coalesce(defaclnamespace::regnamespace::text, '') || '|' || defaclobjtype::text || '|' || defaclacl::text from pg_default_acl
) x(line);
