import "server-only";
import type { Db } from "../db";
import { STATUS_TEMPLATE, TEMPLATE_KIND } from "../whatsapp/templates";
import { orderParams } from "../messages";
import type { Customer, Order, OrderStatus } from "../types";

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
