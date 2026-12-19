"use client";
import { useState, useTransition } from "react";
import { canTransition } from "@/lib/order-status";
import type { Fulfilment, OrderStatus } from "@/lib/types";
import { cancelPendingOrder, updateOrderStatus, type ActionResult } from "./actions";

export function OrderActions({ order }: { order: { id: string; status: OrderStatus; fulfilment: Fulfilment } }) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult | null>(null);
  const [tracking, setTracking] = useState("");
  const [showTracking, setShowTracking] = useState(false);
  const run = (fn: () => Promise<ActionResult>) => start(async () => setResult(await fn()));

  return (
    <div className="space-y-2 border-t pt-2">
      <div className="flex flex-wrap gap-2">
        {canTransition("ready", order) && (
          <button className="btn-primary btn-sm" disabled={pending} onClick={() => run(() => updateOrderStatus({ orderId: order.id, transition: "ready" }))}>Mark ready</button>
        )}
        {canTransition("collected", order) && (
          <button className="btn-primary btn-sm" disabled={pending} onClick={() => run(() => updateOrderStatus({ orderId: order.id, transition: "collected" }))}>Collected</button>
        )}
        {canTransition("shipped", order) && !showTracking && (
          <button className="btn-primary btn-sm" disabled={pending} onClick={() => setShowTracking(true)}>Add tracking</button>
        )}
        {order.status === "pending" && (
          <button className="btn-ghost btn-sm" disabled={pending} onClick={() => confirm("Cancel this unpaid order and release the stock?") && run(() => cancelPendingOrder(order.id))}>
            Cancel unpaid
          </button>
        )}
      </div>
      {showTracking && (
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); run(() => updateOrderStatus({ orderId: order.id, transition: "shipped", tracking })); }}>
          <input className="input" autoFocus placeholder="Royal Mail TT123456789GB or link" value={tracking} onChange={(e) => setTracking(e.target.value)} required />
          <button className="btn-primary btn-sm" disabled={pending}>Send</button>
        </form>
      )}
      {result && <p className={`text-sm ${result.ok ? "text-green-700" : "text-red-600"}`}>{result.message}</p>}
    </div>
  );
}
