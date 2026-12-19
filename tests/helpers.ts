import type { Customer, MessageJob, Order } from "@/lib/types";

export function customer(over: Partial<Customer> = {}): Customer {
  return {
    id: "c1",
    name: "Aisha Khan",
    phone_e164: "+447700900123",
    opted_in: true,
    opted_in_at: "2026-12-01T10:00:00Z",
    opt_in_source: "join_page",
    opted_out_at: null,
    created_at: "2026-12-01T10:00:00Z",
    ...over,
  };
}

export function job(over: Partial<MessageJob> = {}): MessageJob {
  return {
    id: "j1",
    customer_id: "c1",
    template: "order_ready_v2",
    kind: "utility",
    params: { name: "Aisha", order_code: "SM-1042" },
    status: "sending",
    attempts: 1,
    max_attempts: 5,
    next_attempt_at: "2026-12-14T12:00:00Z",
    locked_at: null,
    last_error: null,
    idempotency_key: "order_ready_v2:o1",
    broadcast_id: null,
    order_id: "o1",
    wa_message_id: null,
    created_at: "2026-12-14T12:00:00Z",
    sent_at: null,
    ...over,
  };
}

export function order(over: Partial<Order> = {}): Order {
  return {
    id: "o1",
    code: "SM-1042",
    customer_id: null,
    items: [{ product_id: "p1", variant_id: "v1", code: "SM-101", name: "Emerald Anarkali", size: "M", colour: "", qty: 1, unit_pence: 6500 }],
    total_pence: 6500,
    fulfilment: "collect",
    address: null,
    status: "pending",
    stripe_session_id: "cs_test_1",
    stripe_payment_intent: null,
    tracking: null,
    ref: "ig",
    created_by: null,
    paid_at: null,
    created_at: "2026-12-14T12:00:00Z",
    updated_at: "2026-12-14T12:00:00Z",
    ...over,
  };
}
