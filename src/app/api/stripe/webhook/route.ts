import { NextResponse, type NextRequest } from "next/server";
import type Stripe from "stripe";
import { env } from "@/lib/env";
import { stripe } from "@/lib/stripe";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { handleStripeEvent } from "@/lib/webhooks/stripe-handler";
import { stripeDeps } from "@/lib/webhooks/deps";
import { kickQueue } from "@/lib/queue/run";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const raw = await req.text();
  const sig = req.headers.get("stripe-signature");
  let event: Stripe.Event;
  try {
    if (!sig) throw new Error("missing stripe-signature");
    event = stripe().webhooks.constructEvent(raw, sig, env().STRIPE_WEBHOOK_SECRET);
  } catch (err) {
    console.warn("[stripe] bad signature", (err as Error).message);
    return NextResponse.json({ error: "invalid signature" }, { status: 400 });
  }

  try {
    const result = await handleStripeEvent(event, stripeDeps(supabaseAdmin()));
    if (result.outcome === "paid" && result.messageQueued) kickQueue();
    return NextResponse.json({ received: true, ...result });
  } catch (err) {
    console.error("[stripe] handler failed", event.id, err);
    return NextResponse.json({ error: "handler failed" }, { status: 500 }); // Stripe retries with backoff
  }
}
