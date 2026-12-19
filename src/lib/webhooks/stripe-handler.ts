import type Stripe from "stripe";
import { toE164 } from "../phone";
import type { Address, Order, OrderStatus } from "../types";

export interface StripeWebhookDeps {
  /** Record the event id. Returns false if we've already processed it. */
  claimEvent(eventId: string): Promise<boolean>;
  /** Forget the event id so Stripe's retry is processed (called when handling failed). */
  releaseEvent(eventId: string): Promise<void>;
  getOrder(orderId: string): Promise<Order | null>;
  upsertCustomerByPhone(phoneE164: string, name: string | null): Promise<string>;
  markPaid(orderId: string, data: { customerId: string | null; address: Address | null; paymentIntent: string | null }): Promise<boolean>;
  cancelPending(orderId: string): Promise<boolean>;
  enqueueStatusMessage(orderId: string, status: OrderStatus): Promise<boolean>;
}

export type StripeHandleResult =
  | { outcome: "duplicate" }
  | { outcome: "ignored"; reason: string }
  | { outcome: "paid"; orderId: string; changed: boolean; messageQueued: boolean }
  | { outcome: "cancelled"; orderId: string; changed: boolean };

function orderIdOf(session: Stripe.Checkout.Session): string | null {
  return session.metadata?.order_id || session.client_reference_id || null;
}

/** Stripe moved shipping details between API versions; accept both. */
export function shippingAddressOf(session: Stripe.Checkout.Session): Address | null {
  const s = session as unknown as {
    collected_information?: { shipping_details?: { name?: string; address?: Stripe.Address } | null } | null;
    shipping_details?: { name?: string; address?: Stripe.Address } | null;
  };
  const ship = s.collected_information?.shipping_details ?? s.shipping_details ?? null;
  if (!ship?.address) return null;
  return {
    name: ship.name ?? session.customer_details?.name ?? null,
    line1: ship.address.line1,
    line2: ship.address.line2,
    city: ship.address.city,
    postal_code: ship.address.postal_code,
    country: ship.address.country,
  };
}

export async function handleStripeEvent(event: Stripe.Event, deps: StripeWebhookDeps): Promise<StripeHandleResult> {
  const relevant = [
    "checkout.session.completed",
    "checkout.session.async_payment_succeeded",
    "checkout.session.expired",
    "checkout.session.async_payment_failed",
  ];
  if (!relevant.includes(event.type)) return { outcome: "ignored", reason: `unhandled type ${event.type}` };
  if (!(await deps.claimEvent(event.id))) return { outcome: "duplicate" };

  try {
    const session = event.data.object as Stripe.Checkout.Session;
    const orderId = orderIdOf(session);
    if (!orderId) return { outcome: "ignored", reason: "no order id on session" };

    switch (event.type) {
      case "checkout.session.completed":
      case "checkout.session.async_payment_succeeded": {
        // Bank-debit style methods complete as "unpaid" and settle later.
        if (session.payment_status !== "paid") return { outcome: "ignored", reason: `payment_status=${session.payment_status}` };
        const order = await deps.getOrder(orderId);
        if (!order) return { outcome: "ignored", reason: "order not found" };

        let customerId = order.customer_id;
        if (!customerId) {
          const phone = toE164(session.customer_details?.phone ?? "");
          if (phone) customerId = await deps.upsertCustomerByPhone(phone, session.customer_details?.name ?? null);
        }
        const changed = await deps.markPaid(orderId, {
          customerId,
          address: order.fulfilment === "delivery" ? shippingAddressOf(session) : null,
          paymentIntent: typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id ?? null,
        });
        // Queue even when !changed: covers a retry after we marked paid but crashed before queueing.
        // enqueueStatusMessage is idempotent per (template, order).
        const after = changed ? { status: "paid" as const } : await deps.getOrder(orderId);
        const messageQueued = after?.status === "paid" ? await deps.enqueueStatusMessage(orderId, "paid") : false;
        return { outcome: "paid", orderId, changed, messageQueued };
      }
      case "checkout.session.expired":
      case "checkout.session.async_payment_failed": {
        const changed = await deps.cancelPending(orderId);
        return { outcome: "cancelled", orderId, changed };
      }
    }
    return { outcome: "ignored", reason: "unreachable" };
  } catch (err) {
    await deps.releaseEvent(event.id);
    throw err;
  }
}
