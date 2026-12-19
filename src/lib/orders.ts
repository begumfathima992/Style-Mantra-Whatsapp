import "server-only";
import type Stripe from "stripe";
import { z } from "zod";
import { env } from "./env";
import { stripe } from "./stripe";
import { supabaseAdmin } from "./supabase/admin";
import { publicEnv } from "./public-env";
import { available, type Order, type OrderItem, type ProductWithVariants } from "./types";

export const cartLine = z.object({ variant_id: z.string().uuid(), qty: z.number().int().min(1).max(5) });

export const createOrderInput = z.object({
  lines: z.array(cartLine).min(1).max(10),
  fulfilment: z.enum(["collect", "delivery"]),
  customerId: z.string().uuid().nullable().default(null),
  ref: z.string().max(64).nullable().default(null),
  createdBy: z.string().uuid().nullable().default(null),
  holdMinutes: z.number().int().min(30).max(1440),
  cancelPath: z.string().startsWith("/").default("/"),
});
export type CreateOrderInput = z.input<typeof createOrderInput>;

export class OrderError extends Error {}

/**
 * 1. Price the lines from the DB (never trust the browser)
 * 2. Hold stock + insert pending order atomically (create_pending_order)
 * 3. Create the Stripe Checkout session, expiring when the hold should end
 * If Stripe fails, the order is cancelled and the hold released.
 */
export async function createPendingOrderWithCheckout(raw: CreateOrderInput): Promise<{ order: Order; url: string }> {
  const input = createOrderInput.parse(raw);
  const db = supabaseAdmin();
  const e = env();

  const variantIds = input.lines.map((l) => l.variant_id);
  const { data: rows, error } = await db
    .from("products")
    .select("*, variants!inner(*)")
    .in("variants.id", variantIds)
    .eq("active", true);
  if (error) throw error;
  const products = (rows ?? []) as ProductWithVariants[];

  const items: OrderItem[] = input.lines.map((line) => {
    const product = products.find((p) => p.variants.some((v) => v.id === line.variant_id));
    const variant = product?.variants.find((v) => v.id === line.variant_id);
    if (!product || !variant) throw new OrderError("That item is no longer available.");
    if (available(variant) < line.qty) throw new OrderError(`Sorry, ${product.name} in ${variant.size} has just sold out.`);
    return {
      product_id: product.id,
      variant_id: variant.id,
      code: product.code,
      name: product.name,
      size: variant.size,
      colour: variant.colour,
      qty: line.qty,
      unit_pence: product.price_pence,
    };
  });
  const deliveryFee = input.fulfilment === "delivery" ? e.DELIVERY_FEE_PENCE : 0;
  const total = items.reduce((n, i) => n + i.unit_pence * i.qty, 0) + deliveryFee;

  const { data: order, error: oErr } = await db
    .rpc("create_pending_order", {
      p_items: items,
      p_total_pence: total,
      p_fulfilment: input.fulfilment,
      p_customer_id: input.customerId,
      p_ref: input.ref,
      p_created_by: input.createdBy,
    })
    .single<Order>();
  if (oErr) {
    if (oErr.message.includes("out_of_stock")) throw new OrderError("Sorry, that size has just sold out.");
    throw oErr;
  }

  try {
    const session = await createCheckoutSession(order, items, products, deliveryFee, input);
    await db.from("orders").update({ stripe_session_id: session.id }).eq("id", order.id);
    return { order: { ...order, stripe_session_id: session.id }, url: session.url! };
  } catch (err) {
    await db.rpc("cancel_pending_order", { p_order_id: order.id });
    throw err;
  }
}

async function createCheckoutSession(
  order: Order,
  items: OrderItem[],
  products: ProductWithVariants[],
  deliveryFee: number,
  input: z.output<typeof createOrderInput>,
): Promise<Stripe.Checkout.Session> {
  const site = publicEnv.siteUrl;
  const line_items: Stripe.Checkout.SessionCreateParams.LineItem[] = items.map((i) => {
    const image = products.find((p) => p.id === i.product_id)?.images[0];
    return {
      quantity: i.qty,
      price_data: {
        currency: "gbp",
        unit_amount: i.unit_pence,
        product_data: {
          name: `${i.name} — ${i.size}${i.colour ? ` / ${i.colour}` : ""}`,
          description: i.code,
          ...(image ? { images: [image] } : {}),
        },
      },
    };
  });
  if (deliveryFee > 0) {
    line_items.push({ quantity: 1, price_data: { currency: "gbp", unit_amount: deliveryFee, product_data: { name: "UK delivery" } } });
  }

  // Stripe needs expiry between 30 min and 24 h from now; add a minute of slack.
  const expiresAt = Math.floor(Date.now() / 1000) + Math.max(31, Math.min(input.holdMinutes, 1439)) * 60;
  const metadata = { order_id: order.id, order_code: order.code, ref: input.ref ?? "" };

  return stripe().checkout.sessions.create(
    {
      mode: "payment",
      currency: "gbp",
      line_items,
      client_reference_id: order.id,
      metadata,
      payment_intent_data: { metadata, description: `Style Mantra order ${order.code}` },
      expires_at: expiresAt,
      success_url: `${site}/checkout/success?order=${order.code}&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${site}${input.cancelPath}`,
      // Phone for WhatsApp order updates (already known for staff payment links)
      phone_number_collection: { enabled: !input.customerId },
      ...(input.fulfilment === "delivery" ? { shipping_address_collection: { allowed_countries: ["GB"] } } : {}),
      custom_text: {
        submit: {
          message:
            input.fulfilment === "collect"
              ? `Collect from ${publicEnv.shopName}, ${publicEnv.shopAddress}. We'll send order updates on WhatsApp.`
              : "We'll send order and delivery updates on WhatsApp.",
        },
      },
      locale: "en-GB",
    },
    { idempotencyKey: `checkout:${order.id}` },
  );
}
