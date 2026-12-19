import "server-only";
import { env } from "../env";
import { GraphWhatsAppClient, MockWhatsAppClient, type WhatsAppClient } from "./client";

let instance: WhatsAppClient | undefined;

export function whatsapp(): WhatsAppClient {
  if (!instance) {
    const e = env();
    instance =
      e.WHATSAPP_MODE === "mock" || !e.WA_ACCESS_TOKEN
        ? new MockWhatsAppClient()
        : new GraphWhatsAppClient({
            graphVersion: e.WA_GRAPH_VERSION,
            phoneNumberId: e.WA_PHONE_NUMBER_ID,
            accessToken: e.WA_ACCESS_TOKEN,
            catalogId: e.META_CATALOG_ID,
          });
  }
  return instance;
}

export * from "./client";
