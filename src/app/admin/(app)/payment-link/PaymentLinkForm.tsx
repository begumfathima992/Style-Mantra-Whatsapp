"use client";
import { useActionState, useMemo, useState } from "react";
import Image from "next/image";
import { formatPence } from "@/lib/format";
import { createPaymentLink, type LinkState } from "./actions";

export type PickerProduct = {
  id: string;
  code: string;
  name: string;
  price_pence: number;
  image: string | null;
  variants: { id: string; label: string; available: number }[];
};

export function PaymentLinkForm({ products, defaultPhone, defaultName }: { products: PickerProduct[]; defaultPhone: string; defaultName: string }) {
  const [state, action, pending] = useActionState<LinkState, FormData>(createPaymentLink, null);
  const [q, setQ] = useState("");
  const [productId, setProductId] = useState<string | null>(null);
  const [variantId, setVariantId] = useState("");
  const [fulfilment, setFulfilment] = useState<"collect" | "delivery">("collect");
  const [copied, setCopied] = useState<string | null>(null);

  const matches = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (s ? products.filter((p) => p.code.toLowerCase().includes(s) || p.name.toLowerCase().includes(s)) : products).slice(0, 8);
  }, [q, products]);
  const product = products.find((p) => p.id === productId);

  async function copy(text: string, what: string) {
    await navigator.clipboard.writeText(text);
    setCopied(what);
    setTimeout(() => setCopied(null), 2000);
  }

  if (state?.ok) {
    return (
      <div className="card space-y-4">
        <p className="text-lg font-semibold">Order <span className="font-mono">{state.orderCode}</span> created ✅</p>
        <p className="break-all rounded-lg bg-gray-50 p-3 font-mono text-sm">{state.url}</p>
        <div className="grid gap-2 sm:grid-cols-2">
          <a href={state.waLink} target="_blank" rel="noreferrer" className="btn-wa">Open WhatsApp</a>
          <button className="btn-ghost" onClick={() => copy(state.url, "link")}>{copied === "link" ? "Copied!" : "Copy link"}</button>
          <button className="btn-ghost sm:col-span-2" onClick={() => copy(state.message, "message")}>{copied === "message" ? "Copied!" : "Copy full message"}</button>
        </div>
        <a href="/admin/payment-link" className="block text-center text-brand-700 underline">Create another</a>
      </div>
    );
  }

  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="variant_id" value={variantId} />
      <input type="hidden" name="fulfilment" value={fulfilment} />

      <section className="card space-y-3">
        <h2 className="font-semibold">1. Product</h2>
        {product ? (
          <div className="flex items-center gap-3">
            {product.image && <Image src={product.image} alt="" width={48} height={64} className="h-16 w-12 rounded object-cover" />}
            <div className="flex-1">
              <p className="font-mono text-xs text-gray-500">{product.code}</p>
              <p className="font-medium">{product.name}</p>
              <p className="text-sm">{formatPence(product.price_pence)}</p>
            </div>
            <button type="button" className="text-sm text-brand-700 underline" onClick={() => { setProductId(null); setVariantId(""); }}>Change</button>
          </div>
        ) : (
          <>
            <input className="input" placeholder="Search SM-101 or name" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
            <ul className="divide-y rounded-lg border">
              {matches.map((p) => (
                <li key={p.id}>
                  <button type="button" className="flex w-full items-center justify-between p-3 text-left hover:bg-gray-50" onClick={() => setProductId(p.id)}>
                    <span><span className="font-mono text-xs text-gray-500">{p.code}</span> {p.name}</span>
                    <span className="text-sm">{formatPence(p.price_pence)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        {product && (
          <div>
            <span className="label">Size</span>
            <div className="flex flex-wrap gap-2">
              {product.variants.map((v) => (
                <button type="button" key={v.id} disabled={v.available === 0} onClick={() => setVariantId(v.id)}
                  className={`rounded-lg border px-3 py-2 text-sm disabled:text-gray-300 disabled:line-through ${variantId === v.id ? "border-brand-600 bg-brand-50" : ""}`}>
                  {v.label} <span className="text-xs text-gray-500">({v.available})</span>
                </button>
              ))}
            </div>
            <label className="mt-3 flex items-center gap-2 text-sm">
              Qty <input name="qty" type="number" min={1} max={5} defaultValue={1} className="input w-20" />
            </label>
          </div>
        )}
      </section>

      <section className="card space-y-3">
        <h2 className="font-semibold">2. Collect or delivery</h2>
        <div className="grid grid-cols-2 gap-2">
          {(["collect", "delivery"] as const).map((f) => (
            <button type="button" key={f} onClick={() => setFulfilment(f)} className={`rounded-lg border p-3 font-medium capitalize ${fulfilment === f ? "border-brand-600 bg-brand-50" : ""}`}>
              {f}
            </button>
          ))}
        </div>
        {fulfilment === "delivery" && <p className="text-xs text-gray-500">The customer enters their address on the Stripe page.</p>}
      </section>

      <section className="card space-y-3">
        <h2 className="font-semibold">3. Customer</h2>
        <div>
          <label className="label" htmlFor="phone">WhatsApp number</label>
          <input id="phone" name="phone" type="tel" className="input" defaultValue={defaultPhone} placeholder="07…" required />
        </div>
        <div>
          <label className="label" htmlFor="name">Name (optional)</label>
          <input id="name" name="name" className="input" defaultValue={defaultName} />
        </div>
      </section>

      {state && !state.ok && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{state.error}</p>}
      <button className="btn-primary w-full" disabled={pending || !variantId}>{pending ? "Creating…" : "Create payment link"}</button>
    </form>
  );
}
