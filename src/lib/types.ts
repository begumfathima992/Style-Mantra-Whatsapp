// Row shapes matching supabase/migrations. Regenerate a full Database type with
// `supabase gen types typescript --local > src/lib/database.types.ts` if you prefer.

export const CATEGORIES = ["party", "bridal", "everyday", "eid", "sale"] as const;
export type Category = (typeof CATEGORIES)[number];

export const ORDER_STATUSES = ["pending", "paid", "ready", "collected", "shipped", "cancelled"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
export type Fulfilment = "collect" | "delivery";

export interface Product {
  id: string;
  code: string;
  name: string;
  description: string;
  price_pence: number;
  images: string[];
  category: Category;
  active: boolean;
  published_at: string | null;
  wa_catalog_id: string | null;
  wa_synced_at: string | null;
  wa_sync_error: string | null;
  created_at: string;
  updated_at: string;
}

export interface Variant {
  id: string;
  product_id: string;
  size: string;
  colour: string;
  stock: number;
  reserved: number;
}

export type ProductWithVariants = Product & { variants: Variant[] };

export interface Customer {
  id: string;
  name: string;
  phone_e164: string;
  opted_in: boolean;
  opted_in_at: string | null;
  opt_in_source: string | null;
  opted_out_at: string | null;
  created_at: string;
  email?: string | null;
  description?: string | null;
  demand?: string | null;
}

export interface OrderItem {
  product_id: string;
  variant_id: string;
  code: string;
  name: string;
  size: string;
  colour: string;
  qty: number;
  unit_pence: number;
}

export interface Address {
  name?: string | null;
  line1?: string | null;
  line2?: string | null;
  city?: string | null;
  postal_code?: string | null;
  country?: string | null;
}

export interface Order {
  id: string;
  code: string;
  customer_id: string | null;
  items: OrderItem[];
  total_pence: number;
  fulfilment: Fulfilment;
  address: Address | null;
  status: OrderStatus;
  stripe_session_id: string | null;
  stripe_payment_intent: string | null;
  tracking: string | null;
  ref: string | null;
  created_by: string | null;
  paid_at: string | null;
  created_at: string;
  updated_at: string;
}

export type MessageKind = "marketing" | "utility";
export type JobStatus = "queued" | "sending" | "sent" | "failed" | "skipped";

export interface MessageJob {
  id: string;
  customer_id: string;
  template: string;
  kind: MessageKind;
  params: Record<string, string>;
  status: JobStatus;
  attempts: number;
  max_attempts: number;
  next_attempt_at: string;
  locked_at: string | null;
  last_error: string | null;
  idempotency_key: string;
  broadcast_id: string | null;
  order_id: string | null;
  wa_message_id: string | null;
  created_at: string;
  sent_at: string | null;
}

export interface Broadcast {
  id: string;
  template: string;
  product_ids: string[];
  status: "draft" | "queued" | "sending" | "done" | "cancelled";
  for_date: string;
  created_by: string | null;
  queued_at: string | null;
  created_at: string;
}

export function available(v: Pick<Variant, "stock" | "reserved">): number {
  return Math.max(0, v.stock - v.reserved);
}
