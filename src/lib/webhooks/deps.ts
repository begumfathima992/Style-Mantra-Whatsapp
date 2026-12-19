import "server-only";
import type { Db } from "../db";
import { enqueueOrderStatusMessage } from "../queue/enqueue";
import type { Order } from "../types";
import type { StripeWebhookDeps } from "./stripe-handler";
import { overwritableBy, type CustomerConsent, type WhatsAppWebhookDeps } from "./whatsapp-handler";
import type { WhatsAppClient } from "../whatsapp/client";

export async function claimEvent(db: Db, source: string, eventId: string): Promise<boolean> {
  const { error } = await db.from("webhook_events").insert({ source, event_id: eventId });
  if (!error) return true;
  if (error.code === "23505") return false; // unique violation = already seen
  throw error;
}

export async function releaseEvent(db: Db, source: string, eventId: string) {
  await db.from("webhook_events").delete().eq("source", source).eq("event_id", eventId);
}

/** Find or create a customer by phone. Never touches consent fields of an existing customer. */
export async function upsertCustomerByPhone(db: Db, phone: string, name: string | null): Promise<string> {
  const { data: existing } = await db.from("customers").select("id, name").eq("phone_e164", phone).maybeSingle();
  if (existing) {
    if (!existing.name && name) await db.from("customers").update({ name }).eq("id", existing.id);
    return existing.id as string;
  }
  const { data, error } = await db.from("customers").insert({ phone_e164: phone, name: name ?? "" }).select("id").single();
  if (error?.code === "23505") return upsertCustomerByPhone(db, phone, name); // raced with another insert
  if (error) throw error;
  return data.id as string;
}

export function stripeDeps(db: Db): StripeWebhookDeps {
  return {
    claimEvent: (id) => claimEvent(db, "stripe", id),
    releaseEvent: (id) => releaseEvent(db, "stripe", id),
    getOrder: async (id) => {
      const { data, error } = await db.from("orders").select("*").eq("id", id).maybeSingle<Order>();
      if (error) throw error;
      return data;
    },
    upsertCustomerByPhone: (phone, name) => upsertCustomerByPhone(db, phone, name),
    markPaid: async (orderId, d) => {
      const { data, error } = await db.rpc("mark_order_paid", {
        p_order_id: orderId,
        p_customer_id: d.customerId,
        p_address: d.address,
        p_payment_intent: d.paymentIntent,
      });
      if (error) throw error;
      return data === true;
    },
    cancelPending: async (orderId) => {
      const { data, error } = await db.rpc("cancel_pending_order", { p_order_id: orderId });
      if (error) throw error;
      return data === true;
    },
    enqueueStatusMessage: (orderId, status) => enqueueOrderStatusMessage(db, orderId, status),
  };
}


export function whatsappDeps(db: Db, client: WhatsAppClient): WhatsAppWebhookDeps {
  return {
    claimMessage: (id) => claimEvent(db, "whatsapp", id),
    releaseMessage: (id) => releaseEvent(db, "whatsapp", id),
    findOrCreateCustomer: async (phone, name) => {
      const id = await upsertCustomerByPhone(db, phone, name);
      const { data, error } = await db.from("customers").select("id, opted_in, opted_out_at").eq("id", id).single<CustomerConsent>();
      if (error) throw error;
      return data;
    },
    optOut: async (customerId) => {
      const { error } = await db.from("customers").update({ opted_in: false, opted_out_at: new Date().toISOString() }).eq("id", customerId);
      if (error) throw error;
      // Cancel anything still waiting to go to them.
      await db.from("message_queue").update({ status: "skipped", last_error: "opted_out" }).eq("customer_id", customerId).eq("status", "queued");
    },
    optIn: async (customerId, source) => {
      const { error } = await db
        .from("customers")
        .update({ opted_in: true, opted_in_at: new Date().toISOString(), opt_in_source: source, opted_out_at: null, opt_in_wording: "Replied START/YES on WhatsApp" })
        .eq("id", customerId);
      if (error) throw error;
    },
    storeInbound: async (m) => {
      const { error } = await db
        .from("inbound_messages")
        .upsert({ customer_id: m.customerId, wa_message_id: m.waMessageId, type: m.type, body: m.body?.slice(0, 4000) ?? null }, { onConflict: "wa_message_id", ignoreDuplicates: true });
      if (error) throw error;
    },
    applyStatus: async (waId, status, err) => {
      const { error } = await db
        .from("message_log")
        .update({ status, ...(err ? { error: err } : {}) })
        .eq("wa_message_id", waId)
        .in("status", overwritableBy(status));
      if (error) throw error;
    },
    confirm: async (phone, text) => {
      await client.sendText(phone, text);
    },
  };
}
