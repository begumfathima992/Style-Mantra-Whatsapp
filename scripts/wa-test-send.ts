/**
 * Send ONE new_arrival WhatsApp message to ONE number, through the same function as the admin
 * "Send test to my number" button, and print Meta's API response.
 *
 *   npm run wa:test -- +447700900123            # latest published product with a photo
 *   npm run wa:test -- +447700900123 SM-107     # a specific product
 *   npm run wa:test -- +447700900123 --dry-run  # print the request, send nothing
 *
 * Reads .env.local: WA_ACCESS_TOKEN, WA_PHONE_NUMBER_ID, WA_GRAPH_VERSION,
 * WA_TEMPLATE_NEW_ARRIVAL (default new_arrival), WA_TEMPLATE_LANGUAGE (default en_GB).
 * Marketing rules still apply: the number must be a customer who opted in and hasn't sent STOP.
 * Ignores WHATSAPP_MODE and quiet hours: this always calls the real API (unless --dry-run).
 */
import { adminClient } from "./lib";
import { GraphWhatsAppClient, WhatsAppApiError } from "../src/lib/whatsapp/client";
import { sendNewArrivalTest, TestSendError } from "../src/lib/whatsapp/test-send";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const [rawPhone, productCode] = args.filter((a) => !a.startsWith("--"));
if (!rawPhone) {
  console.error("Usage: npm run wa:test -- <phone> [product code] [--dry-run]");
  process.exit(2);
}

const token = process.env.WA_ACCESS_TOKEN;
const phoneNumberId = process.env.WA_PHONE_NUMBER_ID;
if (!dryRun && (!token || !phoneNumberId)) throw new Error("Set WA_ACCESS_TOKEN and WA_PHONE_NUMBER_ID in .env.local");
const client = dryRun
  ? null
  : new GraphWhatsAppClient({ graphVersion: process.env.WA_GRAPH_VERSION || "v23.0", phoneNumberId: phoneNumberId!, accessToken: token!, catalogId: "" });

try {
  const res = await sendNewArrivalTest(adminClient(), client, {
    phone: rawPhone,
    product: productCode ? { code: productCode } : undefined,
    template: process.env.WA_TEMPLATE_NEW_ARRIVAL || "new_arrival",
    language: process.env.WA_TEMPLATE_LANGUAGE || "en_GB",
    dryRun,
  });
  console.log("Request:", JSON.stringify(res.request, null, 2));
  if (dryRun) {
    console.log("--dry-run: nothing sent.");
  } else {
    console.log("Meta response:", JSON.stringify(res.raw, null, 2));
    console.log(`Accepted by Meta: ${res.messageId}${res.messageStatus ? ` (${res.messageStatus})` : ""}`);
    console.log("Accepted is not delivered: delivered/read statuses only arrive via the webhook.");
  }
} catch (e) {
  if (e instanceof WhatsAppApiError) {
    console.error("Meta error:", JSON.stringify({ httpStatus: e.httpStatus, code: e.code, retryable: e.retryable, message: e.message }, null, 2));
  } else if (e instanceof TestSendError) {
    console.error(e.message);
  } else {
    console.error(e);
  }
  process.exit(1);
}
