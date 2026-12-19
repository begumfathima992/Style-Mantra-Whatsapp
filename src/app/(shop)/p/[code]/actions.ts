"use server";
import { redirect } from "next/navigation";
import { z } from "zod";
import { env } from "@/lib/env";
import { cleanRef } from "@/lib/links";
import { createPendingOrderWithCheckout, OrderError } from "@/lib/orders";

const buySchema = z.object({
  code: z.string().regex(/^SM-\d+$/),
  variant_id: z.string().uuid(),
  fulfilment: z.enum(["collect", "delivery"]),
  ref: z.string().optional(),
});

export async function buyNow(formData: FormData) {
  const parsed = buySchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) redirect("/");
  const { code, variant_id, fulfilment } = parsed.data;
  const ref = cleanRef(parsed.data.ref) ?? "direct";
  const back = `/p/${code}?ref=${encodeURIComponent(ref)}`;

  let url: string;
  try {
    ({ url } = await createPendingOrderWithCheckout({
      lines: [{ variant_id, qty: 1 }],
      fulfilment,
      ref,
      holdMinutes: env().CHECKOUT_HOLD_MINUTES,
      cancelPath: `${back}&cancelled=1`,
    }));
  } catch (e) {
    const msg = e instanceof OrderError ? e.message : "Something went wrong starting checkout. Please try again or message us on WhatsApp.";
    if (!(e instanceof OrderError)) console.error("[buyNow]", e);
    redirect(`${back}&error=${encodeURIComponent(msg)}`);
  }
  redirect(url);
}
