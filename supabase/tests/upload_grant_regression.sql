-- LOCAL TEST ONLY (run by scripts/test-shared-project.sh, step 6).
-- Regression for "permission denied for function is_staff" when staff upload a product photo.
-- Cause: on the shared project the signed-in role can't execute public.is_staff(), which another
-- storage.objects policy calls; Postgres evaluates every write policy on every upload.
\set ON_ERROR_STOP on
\set QUIET on

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data, confirmation_token, recovery_token, email_change_token_new, email_change)
values ('cccccccc-cccc-cccc-cccc-cccccccccccc', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
        'sm-upload@example.test', crypt('sm-password', gen_salt('bf')), now(), now(), now(), '{"provider":"email","providers":["email"]}', '{}', '', '', '', '');
insert into style_mantra.staff (user_id, role, name) values ('cccccccc-cccc-cccc-cccc-cccccccccccc', 'owner', 'SM upload test');

-- 1. Reproduce the remote: authenticated can't run public.is_staff() (and our old leftover policy calls it).
revoke execute on function public.is_staff() from public, authenticated;
create policy product_images_staff_write on storage.objects for insert
  with check (bucket_id = 'product-images' and public.is_staff());

begin;
set local role authenticated;
set local request.jwt.claims = '{"sub":"cccccccc-cccc-cccc-cccc-cccccccccccc","role":"authenticated"}';
do $$
begin
  insert into storage.objects (bucket_id, name) values ('style-mantra-products', 'regression/before.jpg');
  raise exception 'expected the remote bug to reproduce (permission denied for function is_staff)';
exception when insufficient_privilege then
  if sqlerrm not like '%function is_staff%' then raise; end if;
end $$;
rollback;
\echo   reproduced: staff upload fails with "permission denied for function is_staff" ... ok

-- 2. Apply the fix (twice: must be idempotent).
\i supabase/migrations/20261218000200_style_mantra_storage_upload_grant.sql
\i supabase/migrations/20261218000200_style_mantra_storage_upload_grant.sql

-- 3. Invariant: every function called by a write policy on storage.objects that applies to
--    authenticated must be executable by authenticated, or ALL uploads (any bucket) break.
do $$
declare bad text;
begin
  select string_agg(distinct p.oid::regprocedure::text, ', ') into bad
  from pg_policy pol
  join pg_depend d on d.classid = 'pg_policy'::regclass and d.objid = pol.oid and d.refclassid = 'pg_proc'::regclass
  join pg_proc p on p.oid = d.refobjid
  where pol.polrelid = 'storage.objects'::regclass
    and pol.polcmd in ('a', 'w', 'd', '*')
    and pol.polpermissive
    and (pol.polroles = '{0}' or 'authenticated'::regrole = any (pol.polroles))
    and not has_function_privilege('authenticated', p.oid, 'execute');
  assert bad is null, 'authenticated cannot execute functions used by storage write policies: ' || bad;
end $$;
\echo   invariant: authenticated can execute every function used by storage write policies ... ok

-- 4. Staff can upload to our bucket; a signed-in non-staff user still can't.
begin;
set local role authenticated;
set local request.jwt.claims = '{"sub":"cccccccc-cccc-cccc-cccc-cccccccccccc","role":"authenticated"}';
insert into storage.objects (bucket_id, name) values ('style-mantra-products', 'regression/after.jpg');
rollback;
begin;
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated"}';
do $$
begin
  insert into storage.objects (bucket_id, name) values ('style-mantra-products', 'regression/other.jpg');
  raise exception 'non-staff uploaded to style-mantra-products';
exception when insufficient_privilege then
  if sqlerrm like '%function%' then raise; end if;  -- must be an RLS denial, not a grant error
end $$;
rollback;
\echo   after fix: staff upload ok, other-shop user still refused by RLS ... ok

-- clean up
drop policy product_images_staff_write on storage.objects;
delete from style_mantra.staff where user_id = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
delete from auth.users where id = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
