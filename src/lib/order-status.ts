import type { Fulfilment, OrderStatus } from "./types";

/** Allowed staff transitions. pending->paid and pending->cancelled happen via Stripe. */
export const TRANSITIONS: Record<string, { from: OrderStatus; to: OrderStatus; fulfilment?: Fulfilment; label: string }> = {
  ready: { from: "paid", to: "ready", fulfilment: "collect", label: "Mark ready" },
  collected: { from: "ready", to: "collected", fulfilment: "collect", label: "Collected" },
  shipped: { from: "paid", to: "shipped", fulfilment: "delivery", label: "Add tracking" },
};

export type TransitionName = keyof typeof TRANSITIONS;

export function canTransition(name: string, order: { status: OrderStatus; fulfilment: Fulfilment }): boolean {
  const t = TRANSITIONS[name];
  if (!t) return false;
  return order.status === t.from && (!t.fulfilment || t.fulfilment === order.fulfilment);
}

export const STATUS_STYLE: Record<OrderStatus, string> = {
  pending: "bg-gray-100 text-gray-700",
  paid: "bg-blue-100 text-blue-800",
  ready: "bg-amber-100 text-amber-800",
  collected: "bg-green-100 text-green-800",
  shipped: "bg-green-100 text-green-800",
  cancelled: "bg-red-100 text-red-700",
};
