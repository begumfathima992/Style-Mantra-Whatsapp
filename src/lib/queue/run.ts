import "server-only";
import { after } from "next/server";
import { env } from "../env";
import { supabaseAdmin } from "../supabase/admin";
import { whatsapp } from "../whatsapp";
import { processQueue } from "./process";
import { SupabaseJobIdsRepo, SupabaseQueueRepo } from "./repo";
import { toE164 } from "../phone";
import type { ServerEnv } from "../env";

/** Test mode: the only numbers that may receive messages. null = live (everyone). */
export function allowedRecipients(e: ServerEnv): Set<string> | null {
  if (e.WA_SEND_MODE === "live") return null;
  const nums = [e.WA_TEST_RECIPIENT, ...e.WA_TEST_RECIPIENTS.split(",")].map((n) => toE164(n.trim())).filter((n): n is string => !!n);
  return new Set(nums);
}

/** Settings for product batches: test mode unless WA_SEND_MODE=live, and the daily Meta limit. */
export function batchConfig(e: ServerEnv = env()) {
  return { testMode: e.WA_SEND_MODE !== "live", dailyLimit: e.WA_DAILY_LIMIT };
}

export function runQueue(timeBudgetMs = 50_000, scope?: { jobIds: string[]; ignoreQuietHours?: boolean }) {
  const e = env();
  return processQueue({
    // scope = owner "send now": only these jobs, quiet hours ignored. Otherwise the normal queue.
    repo: scope ? new SupabaseJobIdsRepo(supabaseAdmin(), scope.jobIds) : new SupabaseQueueRepo(supabaseAdmin()),
    ignoreQuietHours: !!scope?.ignoreQuietHours,
    allowedRecipients: allowedRecipients(e),
    dailyLimit: e.WA_DAILY_LIMIT,
    client: whatsapp(),
    language: e.WA_TEMPLATE_LANGUAGE,
    templateNames: { new_arrival: e.WA_TEMPLATE_NEW_ARRIVAL },
    batchSize: e.QUEUE_BATCH_SIZE,
    ratePerSecond: e.QUEUE_RATE_PER_SECOND,
    timeBudgetMs,
  });
}

/** Start sending right after the response is sent, so order updates feel instant.
 *  The cron job (/api/cron/send-queue) picks up anything left over. */
export function kickQueue() {
  after(async () => {
    try {
      await runQueue(20_000);
    } catch (err) {
      console.error("[queue] kick failed", err);
    }
  });
}
