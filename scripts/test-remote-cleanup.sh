#!/usr/bin/env bash
# Rehearses supabase/remote-cleanup.sql against a LOCAL replica of the shared project's reported state.
# LOCAL SUPABASE ONLY (`npx supabase start`). Refuses any other database. Wipes the local DB.
set -euo pipefail
cd "$(dirname "$0")/.."
DB_URL="${LOCAL_DB_URL:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}"
case "$DB_URL" in *@127.0.0.1:*|*@localhost:*) ;; *) echo "Refusing: not a local database." >&2; exit 1 ;; esac
PSQL="${PSQL:-$(command -v psql || echo /opt/homebrew/opt/postgresql@17/bin/psql)}"
q() { "$PSQL" "$DB_URL" -X -q -v ON_ERROR_STOP=1 "$@"; }
fp() { q -At -f supabase/tests/fingerprint.sql; }
sm() { q -At -c "select md5(string_agg(c.relname || c.relkind::text, ',' order by c.relname)) from pg_class c where c.relnamespace = 'style_mantra'::regnamespace"; }
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
awk '/PART A:/{f=1} /PART B:/{f=0} f' supabase/remote-cleanup.sql | sed '1s/^/-- /' > "$T/a.sql"
awk '/PART B:/{f=1} f' supabase/remote-cleanup.sql | sed '1s/^/-- /' > "$T/b.sql"
# with the leading "-- ═══" line we cut into, re-comment the header
sed -i '' '/^═/s/^/-- /' "$T/a.sql" "$T/b.sql" 2>/dev/null || sed -i '/^═/s/^/-- /' "$T/a.sql" "$T/b.sql"
expect_abort() { # $1 = label, $2 = part file, $3 = expected message
  local before out; before=$(fp)
  if out=$(q -f "$2" 2>&1); then echo "FAIL: $1 did not abort" >&2; exit 1; fi
  grep -q "$3" <<<"$out" || { echo "FAIL: $1 aborted for the wrong reason: $out" >&2; exit 1; }
  [ "$(fp)" = "$before" ] || { echo "FAIL: $1 changed something" >&2; exit 1; }
  echo "   OK: $1 -> aborted, nothing changed"
}
setup() {
  npx supabase db reset --local --no-seed >/dev/null 2>&1   # local: our style_mantra install is applied
  q -f supabase/tests/remote_eastern_threads.sql
  BASE=$(fp); SM_BASE=$(sm)
  q -f supabase/tests/remote_leftovers_b.sql; AFTER_B=$(fp)
  q -f supabase/tests/remote_leftovers_a.sql
}

echo "1. Replica: Eastern Threads + style_mantra install + the leftovers the diagnostic reported"
setup
echo "   diagnostics run cleanly on it:"
q -At -f supabase/remote-diagnostic.sql | wc -l | xargs echo "     remote-diagnostic.sql rows:"
q -At -F ' | ' -f supabase/remote-diagnostic-2.sql | grep -E "^A |^F |^G |^H " | sed 's/^/     /'

echo "2. Guards: Part A must refuse unsafe states"
q -c "insert into public.broadcasts default values"
expect_abort "row in public.broadcasts" "$T/a.sql" "is not empty"
q -c "delete from public.broadcasts"
q -c "create or replace function public.hold_stock(items jsonb) returns void language plpgsql security definer as \$\$ begin null; end \$\$"
expect_abort "hold_stock body changed" "$T/a.sql" "not byte-for-byte ours"
setup
q -c "alter table public.products add column legacy_code int default nextval('public.product_code_seq')"
expect_abort "Eastern Threads column uses our sequence" "$T/a.sql" "depend"
setup
q -c "alter table public.variants add column cat public.product_category"
expect_abort "Eastern Threads column uses our enum" "$T/a.sql" "depend"
setup

echo "3. Part A on the real replica"
q -f "$T/a.sql"
[ "$(fp)" = "$AFTER_B" ] || { echo "FAIL: Part A removed more/less than the Part A leftovers" >&2; exit 1; }
[ "$(sm)" = "$SM_BASE" ] || { echo "FAIL: style_mantra changed" >&2; exit 1; }
echo "   OK: exactly the Part A leftovers removed; Eastern Threads + style_mantra unchanged"
expect_abort "Part A run twice" "$T/a.sql" "missing or"

echo "4. Guards: Part B must refuse unsafe states"
q -c "create function public.et_check() returns boolean language sql as \$\$ select public.is_staff() \$\$"
expect_abort "Eastern Threads function calls is_staff()" "$T/b.sql" "calls is_staff"
q -c "drop function public.et_check()"
q -c "create policy et_uses_is_staff on public.products for select to authenticated using (is_staff())"
expect_abort "Eastern Threads policy uses is_staff()" "$T/b.sql" "policy other than ours"
q -c "drop policy et_uses_is_staff on public.products"
q -c "create policy et_uses_public_is_staff on public.variants for select to authenticated using (public.is_staff())"
expect_abort "Eastern Threads policy uses public.is_staff()" "$T/b.sql" "policy other than ours"
q -c "drop policy et_uses_public_is_staff on public.variants"

echo "5. Part B on the real replica"
q -f "$T/b.sql"
q -c "set storage.allow_delete_query = 'true'; delete from storage.objects where bucket_id = 'product-images'; delete from storage.buckets where id = 'product-images';"  # = the Storage API step, local only
[ "$(fp)" = "$BASE" ] || { echo "FAIL: after A+B the project is not back to the Eastern Threads baseline" >&2; exit 1; }
[ "$(sm)" = "$SM_BASE" ] || { echo "FAIL: style_mantra changed" >&2; exit 1; }
echo "   OK: after A + B (+ bucket via Storage API) public/auth/storage are byte-for-byte the Eastern Threads baseline"
q -At -c "select 'ET touch_updated_at kept: ' || (select count(*) from pg_proc where proname='touch_updated_at' and pronamespace='public'::regnamespace) || ', products_touch kept: ' || (select count(*) from pg_trigger where tgname='products_touch' and tgrelid='public.products'::regclass) || ', ET products rows: ' || (select count(*) from public.products)" | sed 's/^/   /'
echo "ALL PASSED"
