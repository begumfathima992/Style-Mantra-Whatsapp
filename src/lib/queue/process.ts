import { buildComponents, type TemplateName } from "../whatsapp/templates";
import { WhatsAppApiError, type WhatsAppClient } from "../whatsapp/client";
import type { Customer, MessageJob } from "../types";

/** Storage the processor needs. Implemented over Supabase in ./repo.ts and in-memory in tests. */
export interface QueueRepo {
  claim(limit: number, includeMarketing: boolean): Promise<MessageJob[]>;
  getCustomer(id: string): Promise<Customer | null>;
  markSent(job: MessageJob, waMessageId: string): Promise<void>;
  /** retryAt = null -> permanently failed */
  markFailed(job: MessageJob, error: string, retryAt: Date | null): Promise<void>;
  markSkipped(job: MessageJob, reason: string): Promise<void>;
  /** Distinct customers sent any template since `since` (Meta's rolling 24h tier limit). */
  recipientsSentSince?(since: Date): Promise<number>;
}

/** Skip reason for jobs blocked by test mode. Batches treat these as "done" for that product. */
export const TEST_MODE_SKIP = "test_mode: not a test recipient";

export interface ProcessOptions {
  repo: QueueRepo;
  client: WhatsAppClient;
  language: string;
  /** Owner "send now": also claim marketing during quiet hours (only use with a scoped repo). */
  ignoreQuietHours?: boolean;
  /**
   * TEST MODE: only these E.164 numbers may receive anything; every other job is skipped
   * (never sent). null/undefined = live. Set from WA_SEND_MODE / WA_TEST_RECIPIENT(S).
   */
  allowedRecipients?: Set<string> | null;
  /** Max distinct customers messaged per rolling 24h (Meta tier). Marketing stops at the cap. */
  dailyLimit?: number;
  /** Meta template name per message type, from env (e.g. new_arrival -> WA_TEMPLATE_NEW_ARRIVAL). */
  templateNames?: Partial<Record<TemplateName, string>>;
  batchSize: number;
  ratePerSecond: number;
  /** Stop claiming new work after this long (serverless time limit). */
  timeBudgetMs?: number;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

export interface ProcessResult {
  sent: number;
  failed: number;
  retried: number;
  skipped: number;
}

const CHUNK = 25;

/** Exponential backoff with jitter: 30s, 1m, 2m, 4m ... capped at 1h. */
export function backoffMs(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(30_000 * 2 ** Math.max(0, attempt - 1), 3_600_000);
  return Math.round(base * (0.8 + random() * 0.4));
}

/** No marketing messages 21:00–09:00 UK time. Utility messages always go. */
export function isQuietHours(d: Date): boolean {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: "Europe/London" }).format(d));
  return hour >= 21 || hour < 9;
}

/** Why we must not message this customer, or null if OK. */
export function blockReason(customer: Customer | null, kind: MessageJob["kind"]): string | null {
  if (!customer) return "customer_not_found";
  if (customer.opted_out_at) return "opted_out";
  if (kind === "marketing" && !customer.opted_in) return "not_opted_in";
  return null;
}

export async function processQueue(opts: ProcessOptions): Promise<ProcessResult> {
  const now = opts.now ?? (() => new Date());
  const sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const gapMs = 1000 / opts.ratePerSecond;
  const started = now().getTime();
  const budget = opts.timeBudgetMs ?? 50_000;
  const result: ProcessResult = { sent: 0, failed: 0, retried: 0, skipped: 0 };
  let processed = 0;
  // Meta tier: distinct customers per rolling 24h. Utility (order updates) always goes;
  // marketing is only claimed while we're under the cap, and never more than what's left.
  let capLeft = Infinity;
  if (opts.dailyLimit !== undefined) {
    const used = (await opts.repo.recipientsSentSince?.(new Date(now().getTime() - 24 * 3600_000))) ?? 0;
    capLeft = Math.max(0, opts.dailyLimit - used);
  }

  while (processed < opts.batchSize && now().getTime() - started < budget) {
    const marketingOk = (opts.ignoreQuietHours || !isQuietHours(now())) && capLeft > 0;
    const want = Math.min(CHUNK, opts.batchSize - processed, marketingOk ? capLeft : CHUNK);
    const jobs = await opts.repo.claim(want, marketingOk);
    if (jobs.length === 0) break;

    for (const job of jobs) {
      processed++;
      // Re-check consent at send time: a STOP may have arrived after queueing.
      const customer = await opts.repo.getCustomer(job.customer_id);
      if (opts.allowedRecipients && customer && !opts.allowedRecipients.has(customer.phone_e164)) {
        await opts.repo.markSkipped(job, TEST_MODE_SKIP);
        result.skipped++;
        continue;
      }
      const blocked = blockReason(customer, job.kind);
      if (blocked) {
        await opts.repo.markSkipped(job, blocked);
        result.skipped++;
        continue;
      }

      let components;
      try {
        components = buildComponents(job.template, job.params);
      } catch (e) {
        await opts.repo.markFailed(job, `bad_params: ${(e as Error).message}`, null);
        result.failed++;
        continue;
      }

      try {
        const { messageId } = await opts.client.sendTemplate({
          to: customer!.phone_e164,
          template: opts.templateNames?.[job.template as TemplateName] ?? job.template,
          language: opts.language,
          components,
        });
        await opts.repo.markSent(job, messageId);
        result.sent++;
        if (job.kind === "marketing") capLeft--;
      } catch (e) {
        const err = e instanceof WhatsAppApiError ? e : new WhatsAppApiError(String((e as Error)?.message ?? e), 0, null, true);
        const canRetry = err.retryable && job.attempts < job.max_attempts;
        const retryAt = canRetry ? new Date(now().getTime() + backoffMs(job.attempts, opts.random)) : null;
        await opts.repo.markFailed(job, err.message, retryAt);
        if (canRetry) result.retried++;
        else result.failed++;
      }
      await sleep(gapMs);
    }
  }
  return result;
}
