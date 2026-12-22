import type { Db } from "../db";
import type { Broadcast, Product } from "../types";
import { newArrivalParams } from "../messages";
import { londonDate } from "../format";
import { HELD_BY_META, STOPPED_PREFIX, TEST_MODE_SKIP } from "./process";

/**
 * "Send to all customers" for one product, strictly in batches the owner starts one click at a time.
 *
 * - A batch is the next BATCH_SIZE opted-in customers this product hasn't reached yet, capped by
 *   what's left of the daily Meta limit. Nothing ever queues the next batch automatically.
 * - Only one batch per product can be in progress: a new one is refused while any job is waiting.
 * - A customer is "reached" by a job that is queued, sending, sent or failed (and, in test mode,
 *   skipped by test mode). Cancelled or stopped jobs don't count: those customers are "left".
 * - Never twice: each job's idempotency key is (product, customer, how many earlier jobs of theirs
 *   for this product were cancelled/stopped). Two clicks at the same moment build the same keys, so
 *   the second inserts nothing. Test-mode and live keys differ, so a test run doesn't use people up.
 */
export const BATCH_SIZE = 100;

export interface ProductJob {
  id: string;
  customer_id: string;
  status: "queued" | "sending" | "sent" | "failed" | "skipped";
  last_error: string | null;
  idempotency_key: string;
  created_at: string;
}

/** Storage for batches. Supabase below; in-memory in tests. */
export interface BatchStore {
  /** Every new_arrival job, from any broadcast that includes this product. */
  productJobs(productId: string): Promise<ProductJob[]>;
  /** Opted-in, not opted-out customers, oldest first (stable order). */
  optedInCustomers(): Promise<Array<{ id: string; name: string }>>;
  /** Latest message_log status per job id (accepted, held_for_quality_assessment, delivered, read, failed…). */
  logStatuses(jobIds: string[]): Promise<Map<string, string>>;
  /** Distinct customers sent anything in the window (Meta's rolling 24h limit). */
  recipientsSentSince(since: Date): Promise<number>;
  product(productId: string): Promise<Pick<Product, "id" | "code" | "name" | "price_pence" | "images" | "active">>;
  /** The single-product broadcast that holds this product's batches (created if missing). */
  broadcastFor(productId: string, userId: string): Promise<{ id: string; for_date: string }>;
  /** Insert, ignoring rows whose idempotency_key exists. Returns ids of rows actually inserted. */
  insertJobs(rows: Array<Record<string, unknown>>): Promise<string[]>;
}

export interface BatchCounts {
  size: number;
  sent: number; // accepted by Meta (includes held and delivered)
  delivered: number; // delivered or read
  held: number; // Meta: held_for_quality_assessment, not delivered yet
  failed: number; // refused by Meta, or failed after sending
  waiting: number; // queued or sending
  testSkipped: number; // test mode: not a test number, nobody messaged
  stopped: number; // halted by a Meta block / rate limit / quality warning
}

export interface BatchStats extends BatchCounts {
  testMode: boolean;
  optedIn: number;
  left: number; // opted in and not reached yet: these are what the next batches send to
  everyoneSent: boolean; // every opted-in customer really was sent it (live only)
  dailyLimit: number;
  dailyLeft: number;
  nextSize: number; // exact size of the next batch (0 = can't send now)
  lastBatch: (BatchCounts & { at: string }) | null;
  stopReason: string | null; // why the last batch was stopped, if it was
}

const isStopped = (j: ProductJob) => j.status === "skipped" && !!j.last_error?.startsWith(STOPPED_PREFIX);
const isTestSkip = (j: ProductJob) => j.status === "skipped" && j.last_error === TEST_MODE_SKIP;
const isWaiting = (j: ProductJob) => j.status === "queued" || j.status === "sending";

export function reaches(j: ProductJob, testMode: boolean): boolean {
  if (isWaiting(j) || j.status === "sent" || j.status === "failed") return true;
  return testMode && isTestSkip(j);
}

const keyPrefix = (testMode: boolean) => (testMode ? "natest" : "na");
export const batchKey = (productId: string, customerId: string, testMode: boolean, earlierCancelled: number) =>
  `${keyPrefix(testMode)}:${productId}:${customerId}:${earlierCancelled}`;

function count(jobs: ProductJob[], logs: Map<string, string>): BatchCounts {
  const c: BatchCounts = { size: jobs.length, sent: 0, delivered: 0, held: 0, failed: 0, waiting: 0, testSkipped: 0, stopped: 0 };
  for (const j of jobs) {
    const log = logs.get(j.id);
    if (isWaiting(j)) c.waiting++;
    else if (j.status === "failed") c.failed++;
    else if (j.status === "sent") {
      if (log === "failed") c.failed++;
      else {
        c.sent++;
        if (log === "delivered" || log === "read") c.delivered++;
        if (log === HELD_BY_META) c.held++;
      }
    } else if (isTestSkip(j)) c.testSkipped++;
    else if (isStopped(j)) c.stopped++;
  }
  return c;
}

/** One job per customer for the totals: the one that says most about them. */
function bestPerCustomer(jobs: ProductJob[]): ProductJob[] {
  const rank = (j: ProductJob) => (j.status === "sent" ? 5 : isWaiting(j) ? 4 : j.status === "failed" ? 3 : isTestSkip(j) ? 2 : isStopped(j) ? 1 : 0);
  const best = new Map<string, ProductJob>();
  for (const j of jobs) {
    const b = best.get(j.customer_id);
    if (!b || rank(j) > rank(b)) best.set(j.customer_id, j);
  }
  return [...best.values()];
}

export interface BatchConfig {
  testMode: boolean;
  dailyLimit: number;
  now?: Date;
}

async function load(store: BatchStore, productId: string, cfg: BatchConfig) {
  const now = cfg.now ?? new Date();
  const [all, customers, used] = await Promise.all([
    store.productJobs(productId),
    store.optedInCustomers(),
    store.recipientsSentSince(new Date(now.getTime() - 24 * 3600_000)),
  ]);
  // In live mode a test run's rows (skipped by test mode) mean nothing: ignore them.
  const jobs = cfg.testMode ? all : all.filter((j) => !isTestSkip(j));
  const reached = new Set(jobs.filter((j) => reaches(j, cfg.testMode)).map((j) => j.customer_id));
  const left = customers.filter((c) => !reached.has(c.id));
  const dailyLeft = Math.max(0, cfg.dailyLimit - used);
  return { jobs, customers, left, dailyLeft };
}

export async function productBatchStats(store: BatchStore, productId: string, cfg: BatchConfig): Promise<BatchStats> {
  const { jobs, customers, left, dailyLeft } = await load(store, productId, cfg);
  const logs = await store.logStatuses(jobs.filter((j) => j.status === "sent").map((j) => j.id));
  const totals = count(bestPerCustomer(jobs), logs);

  // Last batch = the latest group of batch jobs (one insert, so one created_at).
  const prefix = keyPrefix(cfg.testMode) + ":";
  const batchJobs = jobs.filter((j) => j.idempotency_key.startsWith(prefix));
  const lastAt = batchJobs.reduce<string | null>((m, j) => (m === null || j.created_at > m ? j.created_at : m), null);
  const last = lastAt ? batchJobs.filter((j) => j.created_at === lastAt) : [];
  const lastBatch = lastAt ? { ...count(last, logs), at: lastAt } : null;
  const stopReason = last.find(isStopped)?.last_error?.slice(STOPPED_PREFIX.length) ?? null;

  const sentIds = new Set(jobs.filter((j) => j.status === "sent").map((j) => j.customer_id));
  const everyoneSent = !cfg.testMode && customers.length > 0 && customers.every((c) => sentIds.has(c.id));

  return {
    ...totals,
    testMode: cfg.testMode,
    optedIn: customers.length,
    left: left.length,
    everyoneSent,
    dailyLimit: cfg.dailyLimit,
    dailyLeft,
    nextSize: totals.waiting > 0 ? 0 : Math.min(BATCH_SIZE, left.length, dailyLeft),
    lastBatch,
    stopReason,
  };
}

/** A refusal to show the owner as-is (not a crash). */
export class BatchError extends Error {}

/**
 * Queue exactly one batch. `expected` is the number the owner confirmed; if the real number
 * differs (another batch ran, a STOP arrived…), nothing is queued and they're asked to reload.
 */
export async function enqueueNextBatch(
  store: BatchStore,
  o: { productId: string; userId: string; expected: number } & BatchConfig,
): Promise<{ jobIds: string[] }> {
  const product = await store.product(o.productId);
  if (!product.active || product.images.length === 0) throw new BatchError("Publish the product with a photo first.");

  const { jobs, left, dailyLeft } = await load(store, o.productId, o);
  const waiting = jobs.filter(isWaiting).length;
  if (waiting > 0) throw new BatchError(`The current batch hasn't finished: ${waiting} waiting. The next one unlocks when it's done.`);
  if (left.length === 0) throw new BatchError("There's nobody left to send this product to.");
  if (dailyLeft === 0) throw new BatchError(`Daily WhatsApp limit reached (${o.dailyLimit} customers in 24 hours). Try again later.`);

  const size = Math.min(BATCH_SIZE, left.length, dailyLeft);
  if (size !== o.expected) throw new BatchError(`The numbers changed: the next batch is now ${size}, not ${o.expected}. Nothing was sent. Reload the page and check again.`);

  const earlier = new Map<string, number>();
  for (const j of jobs) if (j.status === "skipped" && !isTestSkip(j)) earlier.set(j.customer_id, (earlier.get(j.customer_id) ?? 0) + 1);

  const bc = await store.broadcastFor(o.productId, o.userId);
  const rows = left.slice(0, size).map((c) => ({
    customer_id: c.id,
    template: "new_arrival",
    kind: "marketing" as const,
    params: newArrivalParams(c, [product as Product], bc.for_date),
    idempotency_key: batchKey(o.productId, c.id, o.testMode, earlier.get(c.id) ?? 0),
    broadcast_id: bc.id,
    max_attempts: 3,
  }));
  return { jobIds: await store.insertJobs(rows) };
}

// ── Supabase ─────────────────────────────────────────────────────────────────
export class SupabaseBatchStore implements BatchStore {
  constructor(private readonly db: Db) {}

  async productJobs(productId: string) {
    const { data: bcs, error } = await this.db.from("broadcasts").select("id").contains("product_ids", [productId]);
    if (error) throw error;
    const ids = (bcs ?? []).map((b) => b.id as string);
    if (ids.length === 0) return [];
    const out: ProductJob[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error: qErr } = await this.db
        .from("message_queue")
        .select("id, customer_id, status, last_error, idempotency_key, created_at")
        .in("broadcast_id", ids)
        .eq("template", "new_arrival")
        .order("id")
        .range(from, from + 999);
      if (qErr) throw qErr;
      out.push(...((data ?? []) as ProductJob[]));
      if (!data || data.length < 1000) break;
    }
    return out;
  }

  async optedInCustomers() {
    const out: Array<{ id: string; name: string }> = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await this.db
        .from("customers")
        .select("id, name")
        .eq("opted_in", true)
        .is("opted_out_at", null)
        .order("created_at")
        .order("id")
        .range(from, from + 999);
      if (error) throw error;
      out.push(...((data ?? []) as typeof out));
      if (!data || data.length < 1000) break;
    }
    return out;
  }

  async logStatuses(jobIds: string[]) {
    const out = new Map<string, string>();
    for (let i = 0; i < jobIds.length; i += 150) {
      const { data, error } = await this.db
        .from("message_log")
        .select("job_id, status, updated_at")
        .in("job_id", jobIds.slice(i, i + 150))
        .not("wa_message_id", "is", null)
        .order("updated_at");
      if (error) throw error;
      for (const r of data ?? []) out.set(r.job_id as string, r.status as string);
    }
    return out;
  }

  async recipientsSentSince(since: Date) {
    const { data, error } = await this.db.from("message_queue").select("customer_id").eq("status", "sent").gte("sent_at", since.toISOString()).limit(100_000);
    if (error) throw error;
    return new Set((data ?? []).map((r) => r.customer_id as string)).size;
  }

  async product(productId: string) {
    const { data, error } = await this.db.from("products").select("id, code, name, price_pence, images, active").eq("id", productId).single<Product>();
    if (error) throw error;
    return data;
  }

  async broadcastFor(productId: string, userId: string) {
    const { data: existing } = await this.db
      .from("broadcasts")
      .select("*")
      .eq("product_ids", `{${productId}}`)
      .in("status", ["queued", "sending", "done"])
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle<Broadcast>();
    if (existing) return existing;
    const { data, error } = await this.db
      .from("broadcasts")
      .insert({ product_ids: [productId], for_date: londonDate(), created_by: userId, status: "queued", queued_at: new Date().toISOString() })
      .select()
      .single<Broadcast>();
    if (error) throw error;
    return data;
  }

  async insertJobs(rows: Array<Record<string, unknown>>) {
    const { data, error } = await this.db.from("message_queue").upsert(rows, { onConflict: "idempotency_key", ignoreDuplicates: true }).select("id");
    if (error) throw error;
    return (data ?? []).map((r) => r.id as string);
  }
}
