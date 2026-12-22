/**
 * Send ONE new_arrival message to ONE opted-in number, right now, bypassing the queue and quiet
 * hours. Used by `npm run wa:test` and the admin "Send test to my number" button, so both make
 * exactly the same Meta call (template, language, components, public image URL) as the queue does.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Customer, Product } from "../types";
import { newArrivalParams } from "../messages";
import { londonDate } from "../format";
import { maskPhone, toE164 } from "../phone";
import { buildComponents } from "./templates";
import type { SendTemplateInput, WhatsAppClient } from "./client";

type AnyDb = SupabaseClient<any, any, any>;

export interface TestSendOptions {
  phone: string;
  /** Product code (SM-107) or id; omitted = latest published product with a photo. */
  product?: { code?: string; id?: string };
  template: string;
  language: string;
  dryRun?: boolean;
}

export interface TestSendResult {
  request: SendTemplateInput & { to: string };
  productCode: string;
  messageId?: string;
  /** e.g. "accepted" or "held_for_quality_assessment" */
  messageStatus?: string;
  raw?: unknown;
}

export class TestSendError extends Error {}

export async function sendNewArrivalTest(db: AnyDb, client: WhatsAppClient | null, o: TestSendOptions): Promise<TestSendResult> {
  const phone = toE164(o.phone);
  if (!phone) throw new TestSendError(`Not a valid phone number: ${o.phone}`);

  // Same marketing consent rule as the queue.
  const { data: customer, error: cErr } = await db
    .from("customers")
    .select("id, name, opted_in, opted_out_at")
    .eq("phone_e164", phone)
    .maybeSingle<Pick<Customer, "id" | "name" | "opted_in" | "opted_out_at">>();
  if (cErr) throw cErr;
  if (!customer) throw new TestSendError(`${maskPhone(phone)} is not a customer. Add them via /join or CSV import first.`);
  if (!customer.opted_in || customer.opted_out_at) throw new TestSendError(`${maskPhone(phone)} has not opted in to marketing (or sent STOP).`);

  let q = db.from("products").select("code, name, price_pence, images").eq("active", true);
  if (o.product?.id) q = q.eq("id", o.product.id);
  else if (o.product?.code) q = q.eq("code", o.product.code.toUpperCase());
  else q = q.order("published_at", { ascending: false });
  const { data: products, error: pErr } = await q.limit(20);
  if (pErr) throw pErr;
  const product = (products as Pick<Product, "code" | "name" | "price_pence" | "images">[] | null)?.find((p) => p.images.length > 0);
  if (!product) throw new TestSendError("Product not found, not published, or has no photo.");

  const components = buildComponents("new_arrival", newArrivalParams(customer, [product], londonDate()));
  const request = { to: phone, template: o.template, language: o.language, components };
  if (o.dryRun || !client) return { request: { ...request, to: maskPhone(phone) }, productCode: product.code };

  const sent = await client.sendTemplate(request);
  const { messageId, raw } = sent;
  const messageStatus = sent.messageStatus ?? (raw as { messages?: Array<{ message_status?: string }> } | undefined)?.messages?.[0]?.message_status;
  // Log what Meta actually said: a held message is not "accepted" for delivery yet.
  const logStatus = messageStatus === "held_for_quality_assessment" ? messageStatus : "accepted";
  await db.from("message_log").insert({ customer_id: customer.id, template: o.template, status: logStatus, wa_message_id: messageId, error: "test send" });
  return { request: { ...request, to: maskPhone(phone) }, productCode: product.code, messageId, messageStatus, raw };
}
