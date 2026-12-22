import "server-only";
import type { Db } from "../db";
import type { Customer, MessageJob } from "../types";
import { HELD_BY_META, STOPPED_PREFIX, type QueueRepo } from "./process";

export class SupabaseQueueRepo implements QueueRepo {
  constructor(private readonly db: Db) {}

  async claim(limit: number, includeMarketing: boolean) {
    const { data, error } = await this.db.rpc("claim_message_jobs", { p_limit: limit, p_include_marketing: includeMarketing });
    if (error) throw error;
    return (data ?? []) as MessageJob[];
  }

  async getCustomer(id: string) {
    const { data, error } = await this.db.from("customers").select("*").eq("id", id).maybeSingle();
    if (error) throw error;
    return data as Customer | null;
  }

  async markSent(job: MessageJob, waMessageId: string, metaStatus?: string) {
    const at = new Date().toISOString();
    await this.must(
      this.db.from("message_queue").update({ status: "sent", wa_message_id: waMessageId, sent_at: at, locked_at: null, last_error: null }).eq("id", job.id),
    );
    await this.must(
      this.db.from("message_log").upsert(
        { customer_id: job.customer_id, template: job.template, status: metaStatus === HELD_BY_META ? HELD_BY_META : "accepted", wa_message_id: waMessageId, job_id: job.id },
        { onConflict: "wa_message_id", ignoreDuplicates: true },
      ),
    );
  }

  async markFailed(job: MessageJob, error: string, retryAt: Date | null) {
    await this.must(
      this.db
        .from("message_queue")
        .update(
          retryAt
            ? { status: "queued", next_attempt_at: retryAt.toISOString(), locked_at: null, last_error: error }
            : { status: "failed", locked_at: null, last_error: error },
        )
        .eq("id", job.id),
    );
    if (!retryAt) {
      await this.must(this.db.from("message_log").insert({ customer_id: job.customer_id, template: job.template, status: "failed", error, job_id: job.id }));
    }
  }

  async recipientsSentSince(since: Date) {
    const { data, error } = await this.db
      .from("message_queue")
      .select("customer_id")
      .eq("status", "sent")
      .gte("sent_at", since.toISOString())
      .limit(100_000);
    if (error) throw error;
    return new Set((data ?? []).map((r) => r.customer_id as string)).size;
  }

  async stopQueuedMarketing(reason: string) {
    const { data, error } = await this.db
      .from("message_queue")
      .update({ status: "skipped", locked_at: null, last_error: STOPPED_PREFIX + reason })
      .eq("status", "queued")
      .eq("kind", "marketing")
      .select("id");
    if (error) throw error;
    return data?.length ?? 0;
  }

  async markSkipped(job: MessageJob, reason: string) {
    await this.must(this.db.from("message_queue").update({ status: "skipped", locked_at: null, last_error: reason }).eq("id", job.id));
    await this.must(this.db.from("message_log").insert({ customer_id: job.customer_id, template: job.template, status: "skipped", error: reason, job_id: job.id }));
  }

  private async must(q: PromiseLike<{ error: unknown }>) {
    const { error } = await q;
    if (error) throw error;
  }
}

/**
 * Claims only the given queued jobs (e.g. one product's new-arrival send), so an owner can send
 * them immediately without releasing anything else in the queue. Each claim is guarded on
 * status = 'queued' and the current attempt count, so a concurrent worker can't double-send.
 */
export class SupabaseJobIdsRepo extends SupabaseQueueRepo {
  private remaining: string[];
  constructor(private readonly scopedDb: Db, jobIds: string[]) {
    super(scopedDb);
    this.remaining = [...jobIds];
  }

  override async claim(limit: number, includeMarketing: boolean) {
    if (!includeMarketing) return []; // scoped sends are new-arrival (marketing) jobs
    const ids = this.remaining.splice(0, limit);
    if (ids.length === 0) return [];
    const { data, error } = await this.scopedDb.from("message_queue").select("*").in("id", ids).eq("status", "queued");
    if (error) throw error;
    const claimed: MessageJob[] = [];
    for (const job of (data ?? []) as MessageJob[]) {
      const { data: row, error: uErr } = await this.scopedDb
        .from("message_queue")
        .update({ status: "sending", locked_at: new Date().toISOString(), attempts: job.attempts + 1 })
        .eq("id", job.id)
        .eq("status", "queued")
        .eq("attempts", job.attempts)
        .select()
        .maybeSingle();
      if (uErr) throw uErr;
      if (row) claimed.push(row as MessageJob);
    }
    return claimed;
  }
}
