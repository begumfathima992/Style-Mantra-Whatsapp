"use server";
import { z } from "zod";
import { requireStaff } from "@/lib/auth";
import { env } from "@/lib/env";
import { formatPence } from "@/lib/format";
import { waMeLink } from "@/lib/links";
import { toE164, toWaDigits } from "@/lib/phone";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { upsertCustomerByPhone } from "@/lib/webhooks/deps";
import { createPendingOrderWithCheckout, OrderError } from "@/lib/orders";

export type LinkState =
  | { ok: true; url: string; orderCode: string; waLink: string; message: string }
  | { ok: false; error: string }
  | null;

const schema = z.object({
  variant_id: z.string().uuid({ message: "Pick a size" }),
  qty: z.coerce.number().int().min(1).max(5),
  fulfilment: z.enum(["collect", "delivery"]),
  phone: z.string().min(6, "Enter the customer's WhatsApp number"),
  name: z.string().trim().max(80).default(""),
});

export async function createPaymentLink(_prev: LinkState, formData: FormData): Promise<LinkState> {
  const { user } = await requireStaff();
  const parsed = schema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the form" };
  const phone = toE164(parsed.data.phone);
  if (!phone) return { ok: false, error: "That phone number doesn't look right. Try 07… or +44…" };

  const db = supabaseAdmin();
  try {
    const customerId = await upsertCustomerByPhone(db, phone, parsed.data.name || null);
    const hours = Math.round(env().PAYMENT_LINK_HOLD_MINUTES / 60);
    const { order, url } = await createPendingOrderWithCheckout({
      lines: [{ variant_id: parsed.data.variant_id, qty: parsed.data.qty }],
      fulfilment: parsed.data.fulfilment,
      customerId,
      createdBy: user.id,
      ref: "staff_link",
      holdMinutes: env().PAYMENT_LINK_HOLD_MINUTES,
    });
    const item = order.items[0]!;
    const greeting = parsed.data.name ? `Hi ${parsed.data.name.split(" ")[0]}` : "Hi";
    const message =
      `${greeting}, here's your Style Mantra payment link for ${item.name} (${item.code}, size ${item.size})` +
      `${item.qty > 1 ? ` ×${item.qty}` : ""} — ${formatPence(order.total_pence)}` +
      `${order.fulfilment === "collect" ? ", to collect from the shop" : " including delivery"}.\n\n${url}\n\n` +
      `Your order number is ${order.code}. We'll hold it for you for ${hours} hours.`;
    return { ok: true, url, orderCode: order.code, message, waLink: waMeLink(toWaDigits(phone), message) };
  } catch (e) {
    if (e instanceof OrderError) return { ok: false, error: e.message };
    console.error("[payment-link]", e);
    return { ok: false, error: "Couldn't create the link: " + (e as Error).message };
  }
}
