#!/usr/bin/env bash
# Proves the Style Mantra migrations leave the other shop's objects untouched.
# LOCAL SUPABASE ONLY (`npx supabase start`). Refuses any other database.
#   scripts/test-shared-project.sh
set -euo pipefail
cd "$(dirname "$0")/.."

DB_URL="${LOCAL_DB_URL:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}"
case "$DB_URL" in
  *@127.0.0.1:*|*@localhost:*) ;;
  *) echo "Refusing: $DB_URL is not a local database." >&2; exit 1 ;;
esac
PSQL="${PSQL:-$(command -v psql || echo /opt/homebrew/opt/postgresql@17/bin/psql)}"
q() { "$PSQL" "$DB_URL" -X -q -v ON_ERROR_STOP=1 "$@"; }

echo "1. Reset local DB to an empty project (no Style Mantra objects)"
npx supabase db reset --local --no-seed >/dev/null 2>&1
q -o /dev/null <<'SQL'
set storage.allow_delete_query = 'true';  -- local test DB only
drop policy if exists style_mantra_products_staff_insert on storage.objects;
drop policy if exists style_mantra_products_staff_update on storage.objects;
drop policy if exists style_mantra_products_staff_delete on storage.objects;
delete from storage.buckets where id = 'style-mantra-products';
set client_min_messages = warning;
drop schema style_mantra cascade;
SQL

echo "2. Create the other shop's clashing objects in public + an auth user"
q -f supabase/tests/eastern_threads_fixture.sql
q -c "insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data, confirmation_token, recovery_token, email_change_token_new, email_change)
      values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'et-staff@example.test', crypt('et-password', gen_salt('bf')), now(), now(), now(), '{\"provider\":\"email\",\"providers\":[\"email\"]}', '{}', '', '', '', '');
      insert into public.staff (user_id, name) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'ET staff');"
BEFORE=$(q -At -f supabase/tests/fingerprint.sql)

echo "3. Apply Style Mantra migrations"
for f in supabase/migrations/*.sql; do q -f "$f"; done
AFTER=$(q -At -f supabase/tests/fingerprint.sql)

echo "   before: $BEFORE"
echo "   after:  $AFTER"
if [ "$BEFORE" != "$AFTER" ]; then echo "FAIL: public/auth/storage changed" >&2; exit 1; fi
echo "   OK: public, auth and storage (other than our own bucket/policies) are byte-for-byte unchanged"

echo "   negative control: the fingerprint must notice a change to the other shop's objects"
CONTROL=$(q -At <<'SQL'
begin;
create or replace function public.is_staff() returns boolean language sql stable as $$ select false $$;
\i supabase/tests/fingerprint.sql
rollback;
SQL
)
if [ "$CONTROL" = "$AFTER" ]; then echo "FAIL: fingerprint missed a replaced function" >&2; exit 1; fi
echo "   OK: a replaced public.is_staff() changes the fingerprint ($CONTROL)"

echo "4. Re-running the migrations must fail without changing anything (no silent overwrite)"
if q -f supabase/migrations/20261218000000_style_mantra_init.sql >/dev/null 2>&1; then echo "FAIL: re-run succeeded" >&2; exit 1; fi
[ "$(q -At -f supabase/tests/fingerprint.sql)" = "$AFTER" ] && echo "   OK: re-run rejected, nothing changed"

echo "5. Behaviour checks"
q -f supabase/tests/behaviour.sql

echo "6. Regression: staff photo upload with a public.is_staff() the signed-in role can't run (remote state)"
q -f supabase/tests/upload_grant_regression.sql
echo "ALL PASSED"
