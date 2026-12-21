import "server-only";
import type { Db } from "../db";
import type { Broadcast, Product } from "../types";
import { newArrivalParams } from "../messages";
import { londonDate } from "../format";
import { TEST_MODE_SKIP } from "./process";

/**
 * "Send to all customers" for one product, in batches. A customer counts as handled for the
 * product once they have a new_arrival job for it that is queued, sending or sent (or was
 * skipped by test mode). Each batch takes the next N opted-in customers who aren't handled yet.
 */
export interface BatchStats {
  optedIn: number;
  sent: number;
  waiting: number; // queued or sending
  testSkipped: number;
  remaining: number; // opted in, not handled yet
}

async function productJobs(db: Db, productId: string) {
  const { data: bcs, error } = await db.from("broadcasts").select("id").contains("product_ids", [productId]);
  if (error) throw error;
  const ids = (bcs ?? []).map((b) => b.id as string);
  if (ids.length === 0) return [];
  const out: Array<{ customer_id: string; status: string; last_error: string | null }> = [];
  for (let from = 0; ; from += 1000) {
    const { data, error: qErr } = await db
      .from("message_queue")
      .select("customer_id, status, last_error")
      .in("broadcast_id", ids)
      .eq("template", "new_arrival")
      .range(from, from + 999);
    if (qErr) throw qErr;
    out.push(...((data ?? []) as typeof out));
    if (!data || data.length < 1000) break;
  }
  return out;
}

const isHandled = (j: { status: string; last_error: string | null }) =>
  j.status === "queued" || j.status === "sending" || j.status === "sent" || (j.status === "skipped" && j.last_error === TEST_MODE_SKIP);

async function optedInIds(db: Db): Promise<Array<{ id: string; name: string }>> {
  const out: Array<{ id: string; name: string }> = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db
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

export async function productBatchStats(db: Db, productId: string): Promise<BatchStats> {
  const [jobs, customers] = await Promise.all([productJobs(db, productId), optedInIds(db)]);
  const handled = new Set(jobs.filter(isHandled).map((j) => j.customer_id));
  return {
    optedIn: customers.length,
    sent: new Set(jobs.filter((j) => j.status === "sent").map((j) => j.customer_id)).size,
    waiting: new Set(jobs.filter((j) => j.status === "queued" || j.status === "sending").map((j) => j.customer_id)).size,
    testSkipped: new Set(jobs.filter((j) => j.status === "skipped" && j.last_error === TEST_MODE_SKIP).map((j) => j.customer_id)).size,
    remaining: customers.filter((c) => !handled.has(c.id)).length,
  };
}

/** Queue new_arrival for the next `size` opted-in customers who haven't had this product. */
export async function enqueueNextBatch(db: Db, productId: string, userId: string, size = 100): Promise<{ jobIds: string[] }> {
  const { data: product, error: pErr } = await db.from("products").select("id, code, name, price_pence, images, active").eq("id", productId).single<Product>();
  if (pErr) throw pErr;
  if (!product.active || product.images.length === 0) throw new Error("Publish the product with a photo first.");

  const [jobs, customers] = await Promise.all([productJobs(db, productId), optedInIds(db)]);
  const handled = new Set(jobs.filter(isHandled).map((j) => j.customer_id));
  const batch = customers.filter((c) => !handled.has(c.id)).slice(0, size);
  if (batch.length === 0) return { jobIds: [] };

  // One single-product broadcast holds all of this product's batches.
  const { data: existing } = await db
    .from("broadcasts")
    .select("*")
    .eq("product_ids", `{${productId}}`)
    .in("status", ["queued", "sending", "done"])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle<Broadcast>();
  let bc = existing;
  if (!bc) {
    const { data, error } = await db
      .from("broadcasts")
      .insert({ product_ids: [productId], for_date: londonDate(), created_by: userId, status: "queued", queued_at: new Date().toISOString() })
      .select()
      .single<Broadcast>();
    if (error) throw error;
    bc = data;
  }

  const rows = batch.map((c) => ({
    customer_id: c.id,
    template: "new_arrival",
    kind: "marketing" as const,
    params: newArrivalParams(c, [product], bc!.for_date),
    idempotency_key: `bc:${bc!.id}:${c.id}`,
    broadcast_id: bc!.id,
    max_attempts: 3,
  }));
  const { data: inserted, error: iErr } = await db
    .from("message_queue")
    .upsert(rows, { onConflict: "idempotency_key", ignoreDuplicates: true })
    .select("id");
  if (iErr) throw iErr;
  return { jobIds: (inserted ?? []).map((r) => r.id as string) };
}
