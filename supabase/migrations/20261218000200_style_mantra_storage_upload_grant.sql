-- Style Mantra — fix "permission denied for function is_staff" on photo upload.
--
-- Postgres evaluates EVERY permissive INSERT/UPDATE/DELETE policy on storage.objects for every
-- upload, not just the ones for our bucket. The old product-images policies (left in place on
-- the shared project) call public.is_staff(); if the signed-in role can't execute it, uploads to
-- style-mantra-products fail too, even though style_mantra.is_staff() would allow them.
--
-- This migration is additive only (GRANTs, no drops/alters), safe to re-run, and a no-op where the
-- privilege already exists. It is the ONLY Style Mantra migration allowed to mention `public`
-- (see tests/migrations.test.ts).

begin;

-- Our own functions (already granted by 20261218000100; re-asserted so this file stands alone).
grant usage on schema style_mantra to authenticated;
grant execute on function style_mantra.is_staff(), style_mantra.is_owner() to authenticated;

-- The leftover public.is_staff() used by the product-images storage policies. Only granted when
-- the function exists AND authenticated can't already run it, so nothing changes otherwise.
-- public.is_staff() only reports whether the caller is in public.staff: safe to expose.
do $$
begin
  if to_regprocedure('public.is_staff()') is not null
     and not has_function_privilege('authenticated', 'public.is_staff()', 'execute') then
    grant execute on function public.is_staff() to authenticated;
  end if;
end $$;

commit;
