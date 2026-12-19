-- Style Mantra — scheduled jobs. Run ONCE by hand in the SQL Editor after the two
-- migrations (not a migration itself: it holds your URL + secret).
--
-- Shared project: pg_cron, pg_net and Vault are project-wide. This file does NOT enable
-- extensions (that would change Eastern Threads' project too); it stops if they're missing.
-- Enable them in Dashboard → Database → Extensions only after agreeing it with Eastern Threads.
-- Every job and secret name is prefixed `style_mantra` / `style-mantra-` so nothing collides.
--
-- Replace the two placeholders before running.

begin;

do $$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    raise exception 'pg_cron is not enabled. Enable it under Database → Extensions (agree with Eastern Threads first).';
  end if;
  if not exists (select 1 from pg_extension where extname = 'pg_net') then
    raise exception 'pg_net is not enabled. Enable it under Database → Extensions (agree with Eastern Threads first).';
  end if;
  if exists (select 1 from cron.job where jobname like 'style-mantra-%') then
    raise exception 'Style Mantra cron jobs already exist. Unschedule them first (see the bottom of this file).';
  end if;
end $$;

select vault.create_secret('https://YOUR-DOMAIN/api/cron/send-queue', 'style_mantra_send_queue_url', 'Style Mantra queue worker URL');
select vault.create_secret('YOUR_CRON_SECRET', 'style_mantra_cron_secret', 'Style Mantra CRON_SECRET');

-- Every minute: run the WhatsApp send-queue worker.
select cron.schedule(
  'style-mantra-send-queue',
  '* * * * *',
  $job$
  select net.http_post(
    url     := (select decrypted_secret from vault.decrypted_secrets where name = 'style_mantra_send_queue_url'),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'style_mantra_cron_secret')
    ),
    body    := '{}'::jsonb,
    timeout_milliseconds := 60000
  );
  $job$
);

-- Every 15 min: safety net in case a checkout.session.expired webhook was missed.
select cron.schedule(
  'style-mantra-release-stale-holds',
  '*/15 * * * *',
  $job$ select style_mantra.cancel_pending_order(o.id)
          from style_mantra.orders o
         where o.status = 'pending' and o.created_at < now() - interval '25 hours' $job$
);

-- Daily: forget processed webhook ids after 30 days.
select cron.schedule(
  'style-mantra-webhook-gc',
  '17 3 * * *',
  $job$ delete from style_mantra.webhook_events where received_at < now() - interval '30 days' $job$
);

commit;

-- To remove (only ours):
--   select cron.unschedule(jobname) from cron.job where jobname like 'style-mantra-%';
--   delete from vault.secrets where name in ('style_mantra_send_queue_url', 'style_mantra_cron_secret');
