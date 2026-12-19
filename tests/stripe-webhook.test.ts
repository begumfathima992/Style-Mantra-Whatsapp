import { describe, expect, it, vi } from "vitest";
import type Stripe from "stripe";
import { handleStripeEvent, shippingAddressOf, type StripeWebhookDeps } from "@/lib/webhooks/stripe-handler";
import type { Order } from "@/lib/types";
import { order as makeOrder } from "./helpers";

function session(over: Partial<Stripe.Checkout.Session> & Record<string, unknown> = {}): Stripe.Checkout.Session {
  return {
    id: "cs_test_1",
    object: "checkout.session",
    payment_status: "paid",
    metadata: { order_id: "o1", order_code: "SM-1042" },
    client_reference_id: "o1",
    customer_details: { name: "Aisha Khan", phone: "+447700900123", email: null, address: null, tax_exempt: "none", tax_ids: [] },
    payment_intent: "pi_123",
    ...over,
  } as unknown as Stripe.Checkout.Session;
}

const event = (type: string, obj: Stripe.Checkout.Session, id = "evt_1") =>
  ({ id, type, object: "event", data: { object: obj } }) as unknown as Stripe.Event;

/** In-memory fake that mimics the SQL functions' guards. */
function fakeDeps(initial: Order) {
  const state = { order: { ...initial }, events: new Set<string>(), queued: new Set<string>(), customers: new Map<string, string>(), stock: { held: 1, stock: 3 } };
  const deps: StripeWebhookDeps = {
    claimEvent: vi.fn(async (id) => (state.events.has(id) ? false : (state.events.add(id), true))),
    releaseEvent: vi.fn(async (id) => void state.events.delete(id)),
    getOrder: vi.fn(async () => ({ ...state.order })),
    upsertCustomerByPhone: vi.fn(async (phone) => {
      if (!state.customers.has(phone)) state.customers.set(phone, `cust_${state.customers.size + 1}`);
      return state.customers.get(phone)!;
    }),
    markPaid: vi.fn(async (_id, d) => {
      if (state.order.status !== "pending") return false;
      state.stock = { held: state.stock.held - 1, stock: state.stock.stock - 1 };
      state.order = { ...state.order, status: "paid", customer_id: d.customerId ?? state.order.customer_id, address: d.address };
      return true;
    }),
    cancelPending: vi.fn(async () => {
      if (state.order.status !== "pending") return false;
      state.stock = { ...state.stock, held: state.stock.held - 1 };
      state.order = { ...state.order, status: "cancelled" };
      return true;
    }),
    enqueueStatusMessage: vi.fn(async (orderId, status) => {
      state.queued.add(`${status}:${orderId}`);
      return true;
    }),
  };
  return { deps, state };
}

describe("handleStripeEvent", () => {
  it("marks paid, decrements stock, attaches customer from Stripe phone and queues order_confirmed", async () => {
    const { deps, state } = fakeDeps(makeOrder());
    const res = await handleStripeEvent(event("checkout.session.completed", session()), deps);
    expect(res).toEqual({ outcome: "paid", orderId: "o1", changed: true, messageQueued: true });
    expect(state.order.status).toBe("paid");
    expect(state.order.customer_id).toBe("cust_1");
    expect(state.stock).toEqual({ held: 0, stock: 2 });
    expect(deps.upsertCustomerByPhone).toHaveBeenCalledWith("+447700900123", "Aisha Khan");
    expect([...state.queued]).toEqual(["paid:o1"]);
  });

  it("keeps the customer already on a staff payment-link order", async () => {
    const { deps, state } = fakeDeps(makeOrder({ customer_id: "staff_cust" }));
    await handleStripeEvent(event("checkout.session.completed", session()), deps);
    expect(deps.upsertCustomerByPhone).not.toHaveBeenCalled();
    expect(state.order.customer_id).toBe("staff_cust");
  });

  it("is idempotent: the same event twice is a no-op", async () => {
    const { deps, state } = fakeDeps(makeOrder());
    const e = event("checkout.session.completed", session());
    await handleStripeEvent(e, deps);
    const second = await handleStripeEvent(e, deps);
    expect(second).toEqual({ outcome: "duplicate" });
    expect(deps.markPaid).toHaveBeenCalledTimes(1);
    expect(state.stock).toEqual({ held: 0, stock: 2 });
  });

  it("a different event for an already-paid order doesn't double-decrement but re-queues idempotently", async () => {
    const { deps, state } = fakeDeps(makeOrder());
    await handleStripeEvent(event("checkout.session.completed", session(), "evt_1"), deps);
    const res = await handleStripeEvent(event("checkout.session.async_payment_succeeded", session(), "evt_2"), deps);
    expect(res).toMatchObject({ outcome: "paid", changed: false, messageQueued: true });
    expect(state.stock).toEqual({ held: 0, stock: 2 });
  });

  it("ignores completed-but-unpaid sessions (delayed payment methods)", async () => {
    const { deps, state } = fakeDeps(makeOrder());
    const res = await handleStripeEvent(event("checkout.session.completed", session({ payment_status: "unpaid" })), deps);
    expect(res.outcome).toBe("ignored");
    expect(state.order.status).toBe("pending");
  });

  it("releases the hold when the session expires", async () => {
    const { deps, state } = fakeDeps(makeOrder());
    const res = await handleStripeEvent(event("checkout.session.expired", session({ payment_status: "unpaid" })), deps);
    expect(res).toEqual({ outcome: "cancelled", orderId: "o1", changed: true });
    expect(state.order.status).toBe("cancelled");
    expect(state.stock).toEqual({ held: 0, stock: 3 });
    expect(deps.enqueueStatusMessage).not.toHaveBeenCalled();
  });

  it("does not cancel an order that was paid", async () => {
    const { deps, state } = fakeDeps(makeOrder({ status: "paid" }));
    const res = await handleStripeEvent(event("checkout.session.expired", session()), deps);
    expect(res).toMatchObject({ changed: false });
    expect(state.order.status).toBe("paid");
  });

  it("releases the event id when processing fails so Stripe's retry is handled", async () => {
    const { deps, state } = fakeDeps(makeOrder());
    deps.markPaid = vi.fn(async () => { throw new Error("db down"); });
    await expect(handleStripeEvent(event("checkout.session.completed", session()), deps)).rejects.toThrow("db down");
    expect(state.events.has("evt_1")).toBe(false);
  });

  it("ignores unrelated event types without recording them", async () => {
    const { deps } = fakeDeps(makeOrder());
    const res = await handleStripeEvent(event("payment_intent.created", session()), deps);
    expect(res.outcome).toBe("ignored");
    expect(deps.claimEvent).not.toHaveBeenCalled();
  });

  it("stores the shipping address for delivery orders (new and old API shapes)", async () => {
    const addr = { line1: "1 Ilford Lane", line2: null, city: "Ilford", postal_code: "IG1 2AA", country: "GB", state: null };
    const newShape = session({ collected_information: { shipping_details: { name: "Aisha", address: addr } } } as unknown as Partial<Stripe.Checkout.Session>);
    const oldShape = session({ shipping_details: { name: "Aisha", address: addr } });
    expect(shippingAddressOf(newShape)?.postal_code).toBe("IG1 2AA");
    expect(shippingAddressOf(oldShape)?.city).toBe("Ilford");

    const { deps, state } = fakeDeps(makeOrder({ fulfilment: "delivery" }));
    await handleStripeEvent(event("checkout.session.completed", newShape), deps);
    expect(state.order.address?.postal_code).toBe("IG1 2AA");
  });
});
