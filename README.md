# Style Mantra

A WhatsApp-first shop for an Asian & modest fashion store on Ilford Lane, London.
Customers find products on WhatsApp and pay on a simple product page. Staff run everything from `/admin` on their phones.

**Stack:** Next.js 16 (App Router, TypeScript) · Tailwind 4 · Supabase (Postgres, Auth, Storage, RLS) · Stripe Checkout · Meta WhatsApp Cloud API · Vercel

> ## ⚠️ Shared Supabase project
> Style Mantra shares its Supabase project with another shop, **Eastern Threads**, which owns the `public` schema.
> - Everything of ours lives in the **`style_mantra`** schema. Our bucket is **`style-mantra-products`**. Nothing in `public`, no other bucket and no auth user is ever created, changed or dropped.
> - **Exposed schemas:** add `style_mantra` under **Project Settings → Data API → Exposed schemas** (keep the existing entries). Without it every API call fails with "schema must be one of…".
> - **Never** run `supabase db reset`, `supabase db push` or `supabase link` against the remote. Reset wipes Eastern Threads' data, and push/link share one migration history with them. Apply our SQL in the SQL Editor (see [Deploy](#deploy-vercel)).
> - **Sign-ins are shared.** A session proves nothing on its own: `/admin` and every staff RLS policy require a row in `style_mantra.staff`. Project-wide settings (Auth sign-ups, SMTP, extensions such as pg_cron) affect both shops: agree changes with Eastern Threads first.
> - `npm run test:db` proves on a local Supabase that our migrations leave `public`, `auth` and `storage` unchanged.

---

## How it fits together

```
Customer ──wa.me / template button──▶ /p/SM-101?ref=…  ──Buy now──▶ Stripe Checkout
                                              │                          │
                                   create_pending_order (holds stock)    │ webhook
                                                                         ▼
                                    /api/stripe/webhook ── mark_order_paid ──▶ queue "order_confirmed"
Staff /admin ── Mark ready / Add tracking / Collected ──────────────────────▶ queue "order_ready_v2" …
Staff /admin ── Publish product ── catalogue sync ── "new_arrival" broadcast ▶ queue × every opted-in customer
                                                                         │
             pg_cron (every minute) ──▶ /api/cron/send-queue ── WhatsAppClient ──▶ Meta Cloud API
Meta ──▶ /api/whatsapp/webhook: STOP/START, delivery statuses → customers, message_log
```

Staff keep chatting with customers in the **WhatsApp Business app** on the shop phone (Meta "coexistence"). The API only sends templates and syncs the catalogue. There is no bot.

## Folder structure

```
supabase/
  config.jsonc                         local Supabase (exposes the style_mantra schema)
  migrations/
    20261218000000_style_mantra_init.sql    schema style_mantra: tables, enums, functions, RLS, our bucket
    20261218000100_style_mantra_grants.sql  API privileges for style_mantra only
    20261218000200_style_mantra_storage_upload_grant.sql  lets signed-in users run is_staff() so photo uploads work (re-runnable)
  cron.sql                             pg_cron jobs (run once by hand: contains your URL + secret)
  remote-diagnostic.sql                read-only report of what the old public-schema migrations left behind
  remote-diagnostic-2.sql              read-only follow-up (exact-body check, dependencies, the 2 bucket files)
  remote-cleanup.sql                   removes those leftovers (Part A / Part B), self-checking; needs explicit OK
  tests/                               shared-project isolation test (fixture, fingerprint, behaviour)
templates/whatsapp/*.json              template definitions to submit to Meta
scripts/
  seed.ts                              sample products (+ staff login, test customer)
  create-staff.ts                      give someone /admin access (never changes an existing shared account)
  test-shared-project.sh               local-only: proves migrations don't touch the other shop (npm run test:db)
  test-remote-cleanup.sh               local-only: rehearses remote-cleanup.sql on a replica (npm run test:cleanup)
  submit-templates.ts                  submit templates to Meta
src/
  proxy.ts                             /admin guard: session AND style_mantra.staff membership (Next 16 "proxy" = old middleware)
  app/
    (shop)/                            public: home, /p/[code], /c/[category], /new/[date], /join, /checkout/success, /privacy
    join-qr/                           printable QR poster for the till
    admin/login, admin/(app)/          staff: dashboard, orders, payment-link, products, broadcasts, customers, inbox
    api/stripe/webhook                 Stripe events (signature-verified, idempotent)
    api/whatsapp/webhook               Meta events (verify token + X-Hub-Signature-256, idempotent)
    api/cron/send-queue                queue worker (Bearer CRON_SECRET)
  lib/
    db.ts                              DB_SCHEMA (style_mantra), PRODUCT_BUCKET, Db client type
    staff.ts / auth.ts                 staff membership check / requireStaff()
    whatsapp/client.ts                 WhatsAppClient interface, Graph + mock implementations
    whatsapp/templates.ts              param schemas + component builders per template
    queue/process.ts                   pure queue processor (consent re-check, rate limit, backoff)
    queue/enqueue.ts                   order-status messages + broadcast fan-out
    webhooks/*-handler.ts              pure webhook logic (unit-tested); deps.ts wires Supabase
    orders.ts                          price → hold stock → Stripe session
    catalog.ts                         Meta catalogue upsert
tests/                                 vitest: webhooks, queue, helpers, migration guardrails
```

## Data model (summary)

All in schema `style_mantra`.

| Table | Notes |
|---|---|
| `staff` | `user_id` (→ auth.users), `role` (`owner` \| `staff`), `name`. The **only** thing that grants admin access |
| `products` | `code` auto `SM-101…`, `price_pence`, `images[]` (first = cover/WhatsApp image), `category`, `active`, `published_at`, `wa_catalog_id` |
| `variants` | `size`, `colour`, `stock`, `reserved` (held by unpaid orders; `reserved ≤ stock`) |
| `customers` | `phone_e164` unique. `opted_in` = marketing consent (+ `opted_in_at`, `opt_in_source`, `opt_in_wording`). `opted_out_at` = replied STOP: **nothing** is sent while set |
| `orders` | `code` auto `SM-1001…`, `items` jsonb, `status` pending→paid→ready→collected / shipped, cancelled. `ref` for attribution |
| `broadcasts` | one new-arrival send, can cover several products (max one draft "combined send" per day) |
| `message_queue` | one row per message to send. `idempotency_key` unique (e.g. `order_ready_v2:<order>`) so nothing is sent twice |
| `message_log` | send results + Meta delivery statuses (sent/delivered/read/failed) |
| `webhook_events` | processed Stripe/Meta event ids (idempotency) |
| `inbound_messages` | inbound WhatsApp messages (for the `/admin/inbox` fallback) |

Stock flow: `create_pending_order` holds stock in the same transaction that creates the order (oversell is impossible) → `mark_order_paid` turns the hold into a real decrement → `cancel_pending_order` releases it on `checkout.session.expired`. All three are idempotent.

---

## Local setup

Prereqs: Node 20+, Docker (for local Supabase), [Supabase CLI](https://supabase.com/docs/guides/cli), [Stripe CLI](https://stripe.com/docs/stripe-cli).

```bash
npm install
cp .env.example .env.local
```

### 1. Supabase (local)

```bash
npx supabase start           # needs Docker; applies supabase/migrations; prints URL + keys
npx supabase db reset --local  # LOCAL ONLY: re-apply migrations from scratch
npm run test:db              # isolation test: our migrations vs a fake Eastern Threads in public
```

`supabase/config.jsonc` already lists `style_mantra` in `api.schemas` (the local "Exposed schemas").
For local work put the local URL and keys (`npx supabase status`) in `.env.development.local`, which overrides `.env.local` during `npm run dev`.
Set `SUPABASE_DB_SCHEMA=style_mantra`: it's the only accepted value, because the migrations create exactly that schema.

Seed sample products and a staff login:

```bash
# in .env.local: SEED_STAFF_EMAIL, SEED_STAFF_PASSWORD, optionally SEED_TEST_PHONE=+447…
npm run seed
```

More staff later: `npx tsx scripts/create-staff.ts name@shop.co.uk 'password' 'Name' staff` (or `owner`).
Because sign-ins are shared with Eastern Threads, if the email already has an account it is **not** changed. The person is just added to `style_mantra.staff` and keeps their existing password. Removing someone's access means deleting their `style_mantra.staff` row, never their auth user.

### 2. Stripe (test mode)

1. Get your test secret key from the Stripe dashboard → `STRIPE_SECRET_KEY=sk_test_…`
2. Forward webhooks locally:
   ```bash
   stripe login
   npm run stripe:listen       # prints whsec_… → STRIPE_WEBHOOK_SECRET
   ```
3. Pay with `4242 4242 4242 4242`, any future date, any CVC.
4. Test expiry/stock release: `stripe trigger checkout.session.expired` won't match a real order. Instead create an order, then in the dashboard **expire** the Checkout Session (or `stripe checkout sessions expire cs_test_…`).

Apple Pay / Google Pay appear automatically on supported devices once your domain is registered in Stripe (Settings → Payment methods → Payment method domains). Not available on `localhost`.

### 3. WhatsApp without Meta (mock mode)

Set `WHATSAPP_MODE=mock`. Sends and catalogue syncs are logged to the console, and everything else works. Run the queue by hand:

```bash
curl -H "Authorization: Bearer $CRON_SECRET" localhost:3000/api/cron/send-queue
```

(Status changes and broadcasts also start sending immediately after the response; the cron only picks up leftovers and retries.)

### 4. Run

```bash
npm run dev          # http://localhost:3000, staff at /admin
npm test             # webhook + queue tests
npm run typecheck
```

---

## Meta / WhatsApp setup

1. **Meta Business portfolio** for the shop (business verification is needed for higher messaging limits).
2. **Create an app** at developers.facebook.com → type *Business* → add the **WhatsApp** product. It gives you a test number and a WhatsApp Business Account (WABA).
   - `WA_PHONE_NUMBER_ID`, `WA_BUSINESS_ACCOUNT_ID` from *WhatsApp → API Setup*
   - `META_APP_ID`, `WA_APP_SECRET` from *App settings → Basic*
3. **Permanent token:** Business settings → System users → add an admin system user → assign the app + WABA + catalogue → generate a token with `whatsapp_business_messaging`, `whatsapp_business_management`, `catalog_management` → `WA_ACCESS_TOKEN`.
4. **Test recipients:** with the test number you can only message up to 5 numbers you add in *API Setup*. Add your own phone and set `SEED_TEST_PHONE`.
5. **Webhook:** *WhatsApp → Configuration* → Callback URL `https://<your-domain>/api/whatsapp/webhook`, Verify token = `WA_VERIFY_TOKEN`. Subscribe to the **messages** field. (For local testing use a tunnel, e.g. `cloudflared tunnel --url localhost:3000`.)
6. **Catalogue:** Commerce Manager → create a catalogue (type *E-commerce*) → connect it to the WhatsApp number (*WhatsApp Manager → Catalog*) → `META_CATALOG_ID`.

### Shop number & coexistence

The shop's real number is already on the WhatsApp Business app. With **coexistence** onboarding (Embedded Signup → "Connect your existing WhatsApp Business app"), the same number works in both the app *and* the Cloud API. Staff keep replying in the app; we send templates through the API. Check it's available for your number/region during onboarding.

If coexistence is **not** available, moving the number to the API removes it from the app. Then staff replies must go through the API: see the `TODO(coexistence-fallback)` notes in `src/lib/whatsapp/client.ts` and `src/app/admin/(app)/inbox/page.tsx`. Inbound messages are already stored in `inbound_messages` for this.

### Templates

Definitions are in `templates/whatsapp/`. They use **named parameters** (`{{name}}`, `{{product}}`…).

| Template | Category | Sent when |
|---|---|---|
| `new_arrival` | MARKETING | owner sends a product in batches of 100, to opted-in customers only. Image header, "Shop now" URL button (`https://<site>/{{1}}`), "Reserve" quick reply, STOP footer |
| `order_confirmed` | UTILITY | Stripe payment succeeded |
| `order_ready_v2` | UTILITY | staff taps **Mark ready** (collection) |
| `order_shipped` | UTILITY | staff taps **Add tracking** (delivery) |
| `order_collected` | UTILITY | staff taps **Collected** (optional: delete the `collected` line in `STATUS_TEMPLATE` if you don't want it) |

Submit them:

```bash
npm run templates:submit -- --dry-run          # check the JSON with your domain filled in
# put a sample product photo at scripts/header-example.jpg (for the new_arrival example)
npm run templates:submit                       # all
npm run templates:submit -- order_ready_v2        # just one
```

Send one test `new_arrival` to one opted-in number (same code path as the queue; prints Meta's response):

```bash
npm run wa:test -- +447700900123 --dry-run   # show the exact request, send nothing
npm run wa:test -- +447700900123 SM-107      # send it (product optional: defaults to the latest published one)
```

### Customer list import, test mode and daily limit

```bash
npm run customers:import -- "customer contacts.xlsx"            # dry run: summary only
npm run customers:import -- "customer contacts.xlsx" --commit   # write (needs migration 20261221000000 first)
```
Columns `CUSTOMER NAME`, `PHONE` (required), `EMAIL`, `DESCRIPTION`, `DEMAND`. UK numbers are normalised to +44 (Excel's lost leading 0 is restored); landlines, blanks and unclear numbers are skipped and reported by row (numbers masked). Anyone who replied STOP stays opted out. Spreadsheets/CSVs are git-ignored: never commit customer data.

- **`WA_SEND_MODE=test`** (the default): the queue only messages `WA_TEST_RECIPIENT` / `WA_TEST_RECIPIENTS`; every other customer's message is *skipped*, never sent. Set `live` only on a real WhatsApp number.
- **`WA_DAILY_LIMIT`** (default 200): distinct customers per rolling 24h. Our Meta tier is 250, so 200 = two batches a day with headroom. Marketing stops at the cap; order updates always go. `QUEUE_RATE_PER_SECOND` defaults to 5.
- **Saving or publishing a product never messages anyone.** (The old "Send now" / combined send queued every customer at once; both are gone.)
- **Product page → "Send to next N customers"** (owner only). Each click, after a confirm showing the exact number, queues the next ≤100 opted-in customers who haven't been sent that product and sends them straight away. Then:
  - No automatic next batch; the button stays locked until the current batch has finished (nothing waiting), is refused 9pm–9am UK, and stops at the daily limit.
  - Never twice: one key per (product, customer); a double click inserts nothing the second time.
  - Shows totals and the last batch: sent, delivered, held by Meta (`held_for_quality_assessment`: not delivered yet), failed, waiting, left. "Everyone has had it" only when every opted-in customer was really sent it.
  - A Meta block (e.g. "API access blocked"), rate limit or quality error **stops the batch**: the unsent are marked `stopped: …`, count as left, and a red warning shows on the page.
  - Cancelled or stopped customers count as left, so a later batch can reach them. In test mode, test-skipped customers count as done for test runs but as left once you go live.
- **Customers page**: totals, search (name, phone, email, notes), Unsubscribe (staff) / Re-subscribe (owner). WhatsApp STOP/UNSUBSCRIBE replies opt people out automatically.

Approval usually takes minutes to a day. If Meta re-categorises a utility template as marketing, reword it to be purely transactional. The site domain is fixed in the `new_arrival` button URL, so submit after you know your production domain. If you change it, submit a new version.

"Reserve" taps arrive as inbound messages with payload `RESERVE:SM-101` and show in the Business app. Staff handle them like any chat.

---

## Deploy (Vercel)

1. **Database (shared project: SQL Editor only, never `db push`/`link`/`reset`).** In the SQL Editor run, in order:
   `supabase/migrations/20261218000000_style_mantra_init.sql`, then `…_style_mantra_grants.sql`, then `…_storage_upload_grant.sql`.
   The last one is the only file that touches `public`: it only adds EXECUTE on the old `public.is_staff()` for `authenticated`, and only if that's missing. Postgres checks every storage write policy on every upload, and our old `product-images` policies call that function. Without it, every photo upload fails with "permission denied for function is_staff".
   Each is one transaction: it either applies fully or not at all, and it fails (rather than overwriting) if a name already exists.
2. **Project Settings → Data API → Exposed schemas:** add `style_mantra`, keeping everything already listed.
3. **Auth:** Authentication → URL configuration is shared with Eastern Threads. Add your domain under *Redirect URLs* and leave their Site URL alone. Don't change sign-up settings without them: staff access is controlled by `style_mantra.staff`, not by who can sign up.
4. Import the repo in Vercel (region `lhr1` is set in `vercel.json`). Add every variable from `.env.example` (production values, `WHATSAPP_MODE=live`, a long random `CRON_SECRET`).
5. Stripe → Developers → Webhooks → add endpoint `https://<domain>/api/stripe/webhook` with events
   `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired` → copy the signing secret to `STRIPE_WEBHOOK_SECRET`.
6. Meta webhook → production URL (see above).
7. **Queue cron:** `pg_cron` and `pg_net` are project-wide, so agree with Eastern Threads before enabling them (Database → Extensions). `cron.sql` won't enable them itself and stops if they're missing. Then replace the URL + secret in `supabase/cron.sql` and run it in the SQL Editor. All job and Vault secret names are prefixed `style-mantra-` / `style_mantra_`.
   (Alternative on Vercel Pro: add `"crons": [{ "path": "/api/cron/send-queue", "schedule": "* * * * *" }]` to `vercel.json`. Vercel sends `Authorization: Bearer $CRON_SECRET` automatically.)
8. Staff logins: `SEED_SAMPLE_PRODUCTS=false npm run seed` (creates the owner from `SEED_STAFF_*`), or `scripts/create-staff.ts`.

---

## Go-live checklist

**Legal & consent**
- [ ] Privacy notice (`/privacy`) checked against what you actually do; ICO registration fee paid
- [ ] `/join` consent wording approved (stored per customer in `opt_in_wording`; bump `CONSENT_VERSION` if changed)
- [ ] Any CSV import only contains customers who really opted in, with evidence of when/how
- [ ] Staff briefed: never add numbers by hand to the marketing list without consent

**Meta**
- [ ] Business verification complete; display name approved
- [ ] Coexistence onboarding done on the real shop number (or fallback inbox built)
- [ ] Payment method added in WhatsApp Manager (marketing & utility messages are charged)
- [ ] All templates **Approved** for `en_GB`
- [ ] Webhook subscribed to `messages`, verified, signature check passing (send STOP from a test phone)
- [ ] Catalogue connected; a published product appears in the WhatsApp catalogue
- [ ] Messaging limit tier is enough for the opted-in list (starts at 250 unique customers/24h until the number earns a higher tier)

**Stripe**
- [ ] Live keys + live webhook secret in Vercel
- [ ] Domain registered for Apple Pay / Google Pay
- [ ] Statement descriptor "STYLE MANTRA"; payouts bank account set
- [ ] One real £1 product bought and refunded end to end

**Shared Supabase project**
- [ ] `style_mantra` added to Data API → Exposed schemas
- [ ] Old objects left in `public` by the first (wrong) migrations cleaned up, with Eastern Threads' agreement (see `supabase/remote-diagnostic.sql`)
- [ ] `npm run test:db` green on the exact SQL being applied
- [ ] Eastern Threads told about: our schema, bucket, cron job names, and that auth users are shared

**App**
- [ ] `supabase/cron.sql` run; `select * from cron.job_run_details order by start_time desc limit 5;` shows successes
- [ ] Every staff member has their own login and a `style_mantra.staff` row (sign-ups are a shared setting: agree with Eastern Threads)
- [ ] Real product photos (replace seeded picsum placeholders); remove `picsum.photos` from `next.config.ts`
- [ ] `NEXT_PUBLIC_WHATSAPP_NUMBER` is the shop number; "Ask on WhatsApp" opens the right chat
- [ ] Till QR printed from `/join-qr?ref=till`
- [ ] Backups: Supabase Point-in-Time Recovery or daily backups on

---

## Behaviour notes

- **Never messages opted-out numbers.** Consent is re-checked when each message is *sent*, not just when queued, and STOP also cancels anything waiting. Marketing needs `opted_in`; order updates go to anyone who hasn't sent STOP (they gave their number for the order).
- **"YES" handling:** `START` always re-subscribes. A bare `YES` only re-subscribes someone who previously sent STOP. Customers say "yes" to staff in normal chat all the time, and that must not count as marketing consent.
- **Quiet hours:** marketing messages wait between 21:00 and 09:00 UK time; order updates always go.
- **Rate limiting:** `QUEUE_RATE_PER_SECOND` (default 20/s) and `QUEUE_BATCH_SIZE` per run. Retryable Meta errors (rate limits, 5xx) back off 30s → 1m → 2m… up to 1h, for up to 5 attempts (3 for marketing).
- **Attribution:** every shop link carries `?ref=` (`wa_na_20261214`, `wa_catalog`, `staff_link`, `home`, `c_bridal`…). It's saved on the order (`orders.ref`) and on sign-ups (`opt_in_source`).
- **Stock holds:** "Buy now" holds stock for `CHECKOUT_HOLD_MINUTES` (Stripe minimum is 30). Staff payment links hold for `PAYMENT_LINK_HOLD_MINUTES` (max 24h).
