import Image from "next/image";
import { requireStaff } from "@/lib/auth";
import { formatDateTime, formatPence } from "@/lib/format";
import { newArrivalParams } from "@/lib/messages";
import { maskPhone } from "@/lib/phone";
import type { Broadcast, Product } from "@/lib/types";
import { cancelBroadcast, removeFromBroadcast } from "./actions";

export const metadata = { title: "New-arrival sends" };

type LogRow = { id: string; template: string; status: string; error: string | null; wa_message_id: string | null; created_at: string; updated_at: string; customers: { name: string | null; phone_e164: string } | null };

/** Meta's statuses in plain words. Only delivered/read are green. */
function statusLabel(s: string): { text: string; cls: string } {
  switch (s) {
    case "read": return { text: "Read", cls: "bg-green-100 text-green-800" };
    case "delivered": return { text: "Delivered", cls: "bg-green-100 text-green-800" };
    case "sent": return { text: "Sent, not delivered yet", cls: "bg-gray-100 text-gray-700" };
    case "accepted": return { text: "Accepted by Meta, no report yet", cls: "bg-gray-100 text-gray-700" };
    case "held_for_quality_assessment": return { text: "Held by Meta, not delivered yet", cls: "bg-amber-100 text-amber-900" };
    case "failed": return { text: "Failed", cls: "bg-red-100 text-red-700" };
    default: return { text: s, cls: "bg-gray-100 text-gray-700" };
  }
}

type Stats = { broadcast_id: string; total: number; pending: number; sent: number; failed: number; skipped: number; delivered: number; read: number };

export default async function BroadcastsPage() {
  const { supabase } = await requireStaff();
  const [{ data: bcs }, { count: audience }, { data: logs }] = await Promise.all([
    supabase.from("broadcasts").select("*").order("created_at", { ascending: false }).limit(20),
    supabase.from("customers").select("id", { count: "exact", head: true }).eq("opted_in", true).is("opted_out_at", null),
    // Messages Meta accepted (have a wamid), newest activity first: delivery reports update these rows.
    supabase.from("message_log").select("id, template, status, error, wa_message_id, created_at, updated_at, customers(name, phone_e164)").not("wa_message_id", "is", null).order("updated_at", { ascending: false }).limit(20),
  ]);
  const reports = (logs ?? []) as unknown as LogRow[];
  const broadcasts = (bcs ?? []) as Broadcast[];
  const productIds = [...new Set(broadcasts.flatMap((b) => b.product_ids))];
  const [{ data: prods }, { data: stats }] = await Promise.all([
    supabase.from("products").select("id, code, name, price_pence, images, active").in("id", productIds.length ? productIds : ["00000000-0000-0000-0000-000000000000"]),
    supabase.from("broadcast_stats").select("*").in("broadcast_id", broadcasts.map((b) => b.id).concat("00000000-0000-0000-0000-000000000000")),
  ]);
  const productMap = new Map(((prods ?? []) as Product[]).map((p) => [p.id, p]));
  const statMap = new Map(((stats ?? []) as Stats[]).map((s) => [s.broadcast_id, s]));
  const drafts = broadcasts.filter((b) => b.status === "draft");
  const history = broadcasts.filter((b) => b.status !== "draft");

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-bold">New-arrival sends</h1>
      <p className="text-sm text-gray-600">{audience ?? 0} customers are opted in. Sends now go one product at a time, 100 customers per click, from each product&apos;s page. This page shows the history.</p>

      {drafts.length === 0 && <p className="card text-gray-500">No combined send waiting.</p>}
      {drafts.map((b) => {
        const products = b.product_ids.map((id) => productMap.get(id)).filter((p): p is Product => !!p && p.active);
        const preview = products.length && products[0]!.images[0] ? newArrivalParams({ name: "Aisha" }, products, b.for_date) : null;
        return (
          <section key={b.id} className="card space-y-3 border-brand-500">
            <p className="font-semibold">Combined send for {b.for_date}</p>
            <ul className="space-y-2">
              {products.map((p) => (
                <li key={p.id} className="flex items-center gap-3">
                  {p.images[0] && <Image src={p.images[0]} alt="" width={40} height={53} className="h-14 w-10 rounded object-cover" />}
                  <span className="flex-1 text-sm"><span className="font-mono text-xs text-gray-500">{p.code}</span> {p.name} · {formatPence(p.price_pence)}</span>
                  <form action={removeFromBroadcast.bind(null, b.id, p.id)}><button className="text-xs text-gray-500 underline">Remove</button></form>
                </li>
              ))}
            </ul>
            {preview && (
              <div className="rounded-xl bg-[#e7fce3] p-3 text-sm">
                <p className="mb-1 text-xs font-semibold text-gray-500">Preview</p>
                <p>Hi {preview.name} ✨ Just arrived at Style Mantra: {preview.product} for {preview.price}.</p>
                <p className="mt-1 text-xs text-gray-500">[Shop now → /{preview.url_suffix}] [Reserve]</p>
              </div>
            )}
            <div className="flex gap-2">
              <p className="flex-1 text-sm text-gray-600">Combined sends are switched off (they went to everyone at once). Send each product from its own page, 100 at a time.</p>
              <form action={cancelBroadcast.bind(null, b.id)}><button className="btn-ghost btn-sm">Discard</button></form>
            </div>
          </section>
        );
      })}

      <section className="space-y-2">
        <h2 className="font-semibold">WhatsApp delivery reports</h2>
        <p className="text-sm text-gray-600">The last 20 messages Meta accepted, updated by Meta&apos;s webhook as they&apos;re delivered, read or fail.</p>
        {reports.length === 0 && <p className="card text-gray-500">No messages yet.</p>}
        {reports.length > 0 && (
          <ul className="card divide-y text-sm">
            {reports.map((r) => {
              const l = statusLabel(r.status);
              return (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>
                    <span className="font-mono text-xs text-gray-500">{r.template}</span>{" "}
                    {r.customers ? `${r.customers.name ?? ""} ${maskPhone(r.customers.phone_e164)}` : "unknown"}
                    {r.error === "test send" && <span className="ml-1 text-xs text-gray-500">(test)</span>}
                  </span>
                  <span className="flex items-center gap-2">
                    <span className={`badge ${l.cls}`}>{l.text}</span>
                    <span className="text-xs text-gray-500">{formatDateTime(r.updated_at)}</span>
                  </span>
                  {r.status === "failed" && r.error && r.error !== "test send" && <span className="w-full text-xs text-red-700">{r.error}</span>}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="space-y-2">
        <h2 className="font-semibold">Recent</h2>
        {history.map((b) => {
          const s = statMap.get(b.id);
          return (
            <div key={b.id} className="card text-sm">
              <div className="flex justify-between">
                <span className="font-medium">{b.product_ids.map((id) => productMap.get(id)?.code).filter(Boolean).join(", ")}</span>
                <span className="text-gray-500">{formatDateTime(b.queued_at ?? b.created_at)} · {b.status}</span>
              </div>
              {s && (
                <p className="mt-1 text-gray-600">
                  {s.sent} sent · {s.delivered} delivered · {s.read} read · {s.pending} waiting · {s.failed} failed · {s.skipped} skipped
                </p>
              )}
              {b.status === "queued" && s && s.pending > 0 && (
                <form action={cancelBroadcast.bind(null, b.id)}><button className="mt-1 text-xs text-red-600 underline">Stop remaining</button></form>
              )}
            </div>
          );
        })}
      </section>
    </div>
  );
}
