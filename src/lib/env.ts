import "server-only";
import { z } from "zod";

/** Server-side env, validated lazily so `next build` works without secrets. */
const serverSchema = z.object({
  NEXT_PUBLIC_SITE_URL: z.string().url(),
  NEXT_PUBLIC_SUPABASE_URL: z.string().url(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(1),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  SUPABASE_DB_SCHEMA: z.literal("style_mantra").default("style_mantra"),
  STRIPE_SECRET_KEY: z.string().min(1),
  STRIPE_WEBHOOK_SECRET: z.string().min(1),
  DELIVERY_FEE_PENCE: z.coerce.number().int().min(0).default(0),
  CHECKOUT_HOLD_MINUTES: z.coerce.number().int().min(30).max(1440).default(30),
  PAYMENT_LINK_HOLD_MINUTES: z.coerce.number().int().min(30).max(1440).default(1440),
  WA_GRAPH_VERSION: z.string().default("v23.0"),
  WA_PHONE_NUMBER_ID: z.string().default(""),
  WA_BUSINESS_ACCOUNT_ID: z.string().default(""),
  WA_ACCESS_TOKEN: z.string().default(""),
  WA_APP_SECRET: z.string().default(""),
  WA_VERIFY_TOKEN: z.string().default(""),
  META_CATALOG_ID: z.string().default(""),
  WA_TEMPLATE_LANGUAGE: z.string().default("en_GB"),
  WHATSAPP_MODE: z.enum(["live", "mock"]).default("live"),
  // Meta template name for the new-arrival message (approved in WhatsApp Manager, language above).
  WA_TEMPLATE_NEW_ARRIVAL: z.string().regex(/^[a-z0-9_]+$/).default("new_arrival"),
  // Number for the admin "Send test to my number" button (E.164; must be an opted-in customer).
  WA_TEST_RECIPIENT: z.string().default(""),
  // SAFETY: "test" (default) only ever messages WA_TEST_RECIPIENT / WA_TEST_RECIPIENTS; every
  // other queued message is skipped. Set "live" only once on a real (non-test) WhatsApp number.
  WA_SEND_MODE: z.enum(["test", "live"]).default("test"),
  WA_TEST_RECIPIENTS: z.string().default(""), // extra test numbers, comma-separated
  // Meta messaging tier: max distinct customers per rolling 24h (250 / 1000 / 10000 / 100000).
  WA_DAILY_LIMIT: z.coerce.number().int().min(1).default(250),
  CRON_SECRET: z.string().default(""),
  QUEUE_BATCH_SIZE: z.coerce.number().int().min(1).max(1000).default(200),
  QUEUE_RATE_PER_SECOND: z.coerce.number().min(0.1).max(80).default(5),
});

export type ServerEnv = z.infer<typeof serverSchema>;
let cached: ServerEnv | undefined;

export function env(): ServerEnv {
  if (!cached) {
    const parsed = serverSchema.safeParse(process.env);
    if (!parsed.success) {
      throw new Error(
        "Invalid environment: " + parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "),
      );
    }
    cached = parsed.data;
  }
  return cached;
}
