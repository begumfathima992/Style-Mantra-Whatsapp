"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireStaff } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { canTransition, TRANSITIONS } from "@/lib/order-status";
import { enqueueOrderStatusMessage } from "@/lib/queue/enqueue";
import { kickQueue } from "@/lib/queue/run";
import type { Order } from "@/lib/types";

export type ActionResult = { ok: boolean; message: string };

const input = z.object({
  orderId: z.string().uuid(),
  transition: z.enum(["ready", "collected", "shipped"]),
  tracking: z.string().trim().max(200).optional(),
});

export async function updateOrderStatus(raw: z.input<typeof input>): Promise<ActionResult> {
  const { supabase } = await requireStaff();
  const parsed = input.safeParse(raw);
  if (!parsed.success) return { ok: false, message: "Invalid request" };
  const { orderId, transition, tracking } = parsed.data;
  const t = TRANSITIONS[transition]!;

  const { data: order } = await supabase.from("orders").select("*").eq("id", orderId).single<Order>();
  if (!order) return { ok: false, message: "Order not found" };
  if (!canTransition(transition, order)) return { ok: false, message: `Can't ${t.label.toLowerCase()} an order that is ${order.status}.` };
  if (transition === "shipped" && !tracking) return { ok: false, message: "Enter the tracking number or link." };

  // Conditional update: only one tap wins if two staff press at once.
  const { data: updated, error } = await supabase
    .from("orders")
    .update({ status: t.to, ...(tracking ? { tracking } : {}) })
    .eq("id", orderId)
    .eq("status", t.from)
    .select("id");
  if (error) return { ok: false, message: error.message };
  if (!updated?.length) return { ok: false, message: "Someone else just updated this order. Refresh." };

  let message = `${order.code} → ${t.to}.`;
  try {
    const queued = await enqueueOrderStatusMessage(supabaseAdmin(), orderId, t.to);
    if (queued) kickQueue();
    message += queued ? " WhatsApp update on its way." : " No WhatsApp sent (no number, or customer opted out).";
  } catch (e) {
    console.error("[orders] enqueue failed", e);
    message += " ⚠ Couldn't queue the WhatsApp message.";
  }
  revalidatePath("/admin/orders");
  return { ok: true, message };
}

export async function cancelPendingOrder(orderId: string): Promise<ActionResult> {
  await requireStaff();
  const { data, error } = await supabaseAdmin().rpc("cancel_pending_order", { p_order_id: orderId });
  revalidatePath("/admin/orders");
  if (error) return { ok: false, message: error.message };
  return data ? { ok: true, message: "Cancelled and stock released." } : { ok: false, message: "Only unpaid orders can be cancelled here." };
}
