/**
 * Send ONE new_arrival WhatsApp message to ONE number, through the same code the send queue uses,
 * and print Meta's API response.
 *
 *   npm run wa:test -- +447700900123            # latest published product with a photo
 *   npm run wa:test -- +447700900123 SM-107     # a specific product
 *   npm run wa:test -- +447700900123 --dry-run  # print the request, send nothing
 *
 * Reads .env.local: WA_ACCESS_TOKEN, WA_PHONE_NUMBER_ID, WA_GRAPH_VERSION,
 * WA_TEMPLATE_NEW_ARRIVAL (default new_arrival), WA_TEMPLATE_LANGUAGE (default en_GB).
 * Marketing rules still apply: the number must be a customer who opted in and hasn't sent STOP.
 * Ignores WHATSAPP_MODE: this always calls the real API (unless --dry-run).
 */
import { adminClient } from "./lib";
import { GraphWhatsAppClient, WhatsAppApiError } from "../src/lib/whatsapp/client";
import { buildComponents } from "../src/lib/whatsapp/templates";
import { newArrivalParams } from "../src/lib/messages";
import { londonDate } from "../src/lib/format";
import { toE164, maskPhone } from "../src/lib/phone";
import { isQuietHours } from "../src/lib/queue/process";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const [rawPhone, productCode] = args.filter((a) => !a.startsWith("--"));
if (!rawPhone) {
  console.error("Usage: npm run wa:test -- <phone> [product code] [--dry-run]");
  process.exit(2);
}
const phone = toE164(rawPhone);
if (!phone) throw new Error(`Not a valid phone number: ${rawPhone}`);

const template = process.env.WA_TEMPLATE_NEW_ARRIVAL || "new_arrival";
const language = process.env.WA_TEMPLATE_LANGUAGE || "en_GB";
const db = adminClient();

// Consent: same rule as the queue for marketing messages.
const { data: customer, error: cErr } = await db
  .from("customers")
  .select("id, name, opted_in, opted_out_at")
  .eq("phone_e164", phone)
  .maybeSingle();
if (cErr) throw cErr;
if (!customer) throw new Error(`${maskPhone(phone)} is not a customer. Add them via /join or CSV import first.`);
if (!customer.opted_in || customer.opted_out_at) throw new Error(`${maskPhone(phone)} has not opted in to marketing (or sent STOP). Not sending.`);

let q = db.from("products").select("code, name, price_pence, images").eq("active", true);
q = productCode ? q.eq("code", productCode.toUpperCase()) : q.order("published_at", { ascending: false });
const { data: products, error: pErr } = await q.limit(20);
if (pErr) throw pErr;
const product = products?.find((p) => p.images.length > 0);
if (!product) throw new Error(productCode ? `${productCode} not found, not published, or has no photo` : "No published product with a photo");

const params = newArrivalParams(customer, [product], londonDate());
const components = buildComponents("new_arrival", params);

console.log("Request:", JSON.stringify({ to: maskPhone(phone), template, language, components }, null, 2));
if (isQuietHours(new Date())) console.warn("Note: it's UK quiet hours (21:00-09:00). The queue would hold this; the test sends anyway.");
if (dryRun) {
  console.log("--dry-run: nothing sent.");
  process.exit(0);
}

const token = process.env.WA_ACCESS_TOKEN;
const phoneNumberId = process.env.WA_PHONE_NUMBER_ID;
if (!token || !phoneNumberId) throw new Error("Set WA_ACCESS_TOKEN and WA_PHONE_NUMBER_ID in .env.local");
const client = new GraphWhatsAppClient({
  graphVersion: process.env.WA_GRAPH_VERSION || "v23.0",
  phoneNumberId,
  accessToken: token,
  catalogId: "",
});

try {
  const { messageId, raw } = await client.sendTemplate({ to: phone, template, language, components });
  console.log("Meta response:", JSON.stringify(raw, null, 2));
  console.log(`Accepted by Meta: ${messageId}`);
  console.log("Accepted is not delivered: delivery needs the number on the test number's allowed list (if using one),");
  console.log("and delivered/read statuses only arrive via the webhook.");
} catch (e) {
  if (e instanceof WhatsAppApiError) {
    console.error("Meta error:", JSON.stringify({ httpStatus: e.httpStatus, code: e.code, retryable: e.retryable, message: e.message }, null, 2));
  } else {
    console.error(e);
  }
  process.exit(1);
}
