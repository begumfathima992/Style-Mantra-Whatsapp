import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { formatDateTime, formatPence } from "@/lib/format";
import { STATUS_STYLE } from "@/lib/order-status";
import { ORDER_STATUSES, type Customer, type Order } from "@/lib/types";
import { OrderActions } from "./OrderActions";

export const metadata = { title: "Orders" };

type Row = Order & { customer: Pick<Customer, "name" | "phone_e164" | "opted_out_at"> | null; messages: { template: string; status: string }[] };

export default async function OrdersPage({ searchParams }: { searchParams: Promise<{ status?: string; fulfilment?: string; q?: string }> }) {
  const sp = await searchParams;
  const { supabase } = await requireStaff();
  const status = sp.status ?? "todo";
  let query = supabase
    .from("orders")
    .select("*, customer:customers(name, phone_e164, opted_out_at), messages:message_queue(template, status)")
    .order("created_at", { ascending: false })
    .limit(100);
  if (status === "todo") query = query.in("status", ["paid", "ready"]);
  else if ((ORDER_STATUSES as readonly string[]).includes(status)) query = query.eq("status", status);
  if (sp.fulfilment === "collect" || sp.fulfilment === "delivery") query = query.eq("fulfilment", sp.fulfilment);
  if (sp.q) {
    const q = sp.q.trim().toUpperCase();
    if (/^SM-\d+$/.test(q)) query = query.eq("code", q);
    else if (/^\+?\d{6,}$/.test(q.replace(/\s/g, ""))) {
      const { data: c } = await supabase.from("customers").select("id").ilike("phone_e164", `%${q.replace(/\D/g, "").slice(-9)}`);
      query = query.in("customer_id", (c ?? []).map((x) => x.id));
    }
  }
  const { data } = await query;
  const orders = (data ?? []) as Row[];

  const tabs = [["todo", "To do"], ["pending", "Unpaid"], ["paid", "Paid"], ["ready", "Ready"], ["shipped", "Shipped"], ["collected", "Collected"], ["cancelled", "Cancelled"], ["all", "All"]];
  const qs = (patch: Record<string, string>) => "?" + new URLSearchParams({ ...(sp as Record<string, string>), status, ...patch }).toString();

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold">Orders</h1>
        <Link href="/admin/payment-link" className="btn-primary btn-sm">+ Payment link</Link>
      </div>
      <div className="flex gap-1 overflow-x-auto text-sm">
        {tabs.map(([v, l]) => (
          <Link key={v} href={qs({ status: v! })} className={`whitespace-nowrap rounded-full px-3 py-1 ${status === v ? "bg-brand-600 text-white" : "bg-white border"}`}>{l}</Link>
        ))}
      </div>
      <form className="flex gap-2">
        <input type="hidden" name="status" value={status} />
        <input name="q" defaultValue={sp.q} placeholder="SM-1042 or phone" className="input" />
        <select name="fulfilment" defaultValue={sp.fulfilment ?? ""} className="input w-36">
          <option value="">Collect + delivery</option>
          <option value="collect">Collect</option>
          <option value="delivery">Delivery</option>
        </select>
        <button className="btn-ghost btn-sm">Filter</button>
      </form>

      <ul className="space-y-3">
        {orders.map((o) => (
          <li key={o.id} className="card space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="font-mono font-bold">{o.code}</span>
                <span className={`badge ${STATUS_STYLE[o.status]}`}>{o.status}</span>
                <span className="badge bg-gray-100 text-gray-700">{o.fulfilment === "collect" ? "Collect" : "Delivery"}</span>
              </div>
              <span className="text-sm text-gray-500">{formatDateTime(o.created_at)}</span>
            </div>
            <div className="text-sm">
              <p className="font-medium">
                {o.customer?.name || "—"} <span className="text-gray-500">{o.customer?.phone_e164 ?? "(no phone yet)"}</span>
                {o.customer?.opted_out_at && <span className="badge ml-2 bg-red-100 text-red-700">opted out</span>}
              </p>
              <ul className="text-gray-700">
                {o.items.map((i) => (
                  <li key={i.variant_id}>{i.qty}× {i.name} ({i.code}) — {i.size}{i.colour ? ` / ${i.colour}` : ""}</li>
                ))}
              </ul>
              <p className="font-semibold">{formatPence(o.total_pence)}{o.ref && <span className="ml-2 text-xs font-normal text-gray-500">ref: {o.ref}</span>}</p>
              {o.address && (
                <p className="text-gray-600">{[o.address.name, o.address.line1, o.address.line2, o.address.city, o.address.postal_code].filter(Boolean).join(", ")}</p>
              )}
              {o.tracking && <p className="text-gray-600">Tracking: {o.tracking}</p>}
              {o.messages.length > 0 && (
                <p className="mt-1 flex flex-wrap gap-1">
                  {o.messages.map((m) => (
                    <span key={m.template} className={`badge ${m.status === "sent" ? "bg-green-50 text-green-700" : m.status === "failed" ? "bg-red-50 text-red-700" : "bg-gray-100 text-gray-600"}`}>
                      {m.template.replace("order_", "")}: {m.status}
                    </span>
                  ))}
                </p>
              )}
            </div>
            <OrderActions order={{ id: o.id, status: o.status, fulfilment: o.fulfilment }} />
          </li>
        ))}
      </ul>
      {orders.length === 0 && <p className="text-gray-500">No orders here.</p>}
    </div>
  );
}
