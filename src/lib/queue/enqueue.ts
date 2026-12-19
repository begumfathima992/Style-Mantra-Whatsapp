import "server-only";
import type { Db } from "../db";
import { STATUS_TEMPLATE, TEMPLATE_KIND } from "../whatsapp/templates";
import { newArrivalParams, orderParams } from "../messages";
import type { Broadcast, Customer, Order, OrderStatus, Product } from "../types";

/**
 * Queue the WhatsApp template that matches an order's new status.
 * Idempotent: one message per (template, order), however often it's called.
 * Returns false when nothing was queued (no template / no customer / opted out).
 */
export async function enqueueOrderStatusMessage(db: Db, orderId: string, status: OrderStatus): Promise<boolean> {
  const template = STATUS_TEMPLATE[status];
  if (!template || template === "new_arrival") return false;

  const { data: order, error } = await db.from("orders").select("*").eq("id", orderId).single<Order>();
  if (error) throw error;
  if (!order.customer_id) return false;

  const { data: customer } = await db.from("customers").select("*").eq("id", order.customer_id).single<Customer>();
  if (!customer || customer.opted_out_at) return false; // never message opted-out numbers

  const { error: insErr } = await db.from("message_queue").upsert(
    {
      customer_id: customer.id,
      template,
      kind: TEMPLATE_KIND[template],
      params: orderParams(template, order, customer),
      idempotency_key: `${template}:${order.id}`,
      order_id: order.id,
    },
    { onConflict: "idempotency_key", ignoreDuplicates: true },
  );
  if (insErr) throw insErr;
  return true;
}

/** Fan a broadcast out to every opted-in customer. Safe to call twice. */
export async function enqueueBroadcast(db: Db, broadcastId: string): Promise<number> {
  const { data: bc, error } = await db.from("broadcasts").select("*").eq("id", broadcastId).single<Broadcast>();
  if (error) throw error;
  if (bc.status !== "draft" && bc.status !== "queued") return 0;

  const { data: products, error: pErr } = await db
    .from("products")
    .select("id, code, name, price_pence, images, published_at")
    .in("id", bc.product_ids)
    .eq("active", true)
    .order("published_at", { ascending: true });
  if (pErr) throw pErr;
  const withImages = (products as Product[]).filter((p) => p.images.length > 0);
  if (withImages.length === 0) throw new Error("Broadcast has no active products with a photo");

  let queued = 0;
  const PAGE = 1000;
  for (let from = 0; ; from += PAGE) {
    const { data: customers, error: cErr } = await db
      .from("customers")
      .select("id, name")
      .eq("opted_in", true)
      .is("opted_out_at", null)
      .order("created_at")
      .range(from, from + PAGE - 1);
    if (cErr) throw cErr;
    if (!customers?.length) break;

    const rows = customers.map((c) => ({
      customer_id: c.id,
      template: "new_arrival",
      kind: "marketing" as const,
      params: newArrivalParams(c, withImages, bc.for_date),
      idempotency_key: `bc:${bc.id}:${c.id}`,
      broadcast_id: bc.id,
      max_attempts: 3,
    }));
    const { error: insErr } = await db.from("message_queue").upsert(rows, { onConflict: "idempotency_key", ignoreDuplicates: true });
    if (insErr) throw insErr;
    queued += rows.length;
    if (customers.length < PAGE) break;
  }

  await db.from("broadcasts").update({ status: "queued", queued_at: new Date().toISOString() }).eq("id", bc.id);
  return queued;
}
