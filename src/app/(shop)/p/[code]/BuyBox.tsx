"use client";
import { useState } from "react";
import { useFormStatus } from "react-dom";
import { buyNow } from "./actions";

type V = { id: string; size: string; colour: string; available: number };

function Submit({ disabled }: { disabled: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button className="btn-primary w-full" disabled={disabled || pending}>
      {pending ? "Taking you to payment…" : "Buy now"}
    </button>
  );
}

export function BuyBox({ productCode, variants, ref_, soldOut }: { productCode: string; variants: V[]; ref_: string | null; soldOut: boolean }) {
  const firstAvailable = variants.find((v) => v.available > 0)?.id ?? "";
  const [variantId, setVariantId] = useState(firstAvailable);
  const [fulfilment, setFulfilment] = useState<"collect" | "delivery">("collect");
  if (soldOut) return <p className="rounded-lg bg-gray-100 p-3 font-medium">Sold out — ask us on WhatsApp about restocks.</p>;

  return (
    <form action={buyNow} className="space-y-4">
      <input type="hidden" name="code" value={productCode} />
      <input type="hidden" name="ref" value={ref_ ?? ""} />
      <input type="hidden" name="variant_id" value={variantId} />
      <input type="hidden" name="fulfilment" value={fulfilment} />
      <fieldset>
        <legend className="label">Size</legend>
        <div className="flex flex-wrap gap-2">
          {variants.map((v) => (
            <button type="button" key={v.id} disabled={v.available === 0} onClick={() => setVariantId(v.id)}
              className={`min-w-12 rounded-lg border px-3 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:text-gray-300 disabled:line-through ${
                variantId === v.id ? "border-brand-600 bg-brand-50 text-brand-700" : "border-gray-300"
              }`}>
              {v.size}{v.colour ? ` · ${v.colour}` : ""}
            </button>
          ))}
        </div>
        {variants.find((v) => v.id === variantId)?.available === 1 && <p className="mt-1 text-sm text-amber-700">Last one!</p>}
      </fieldset>
      <fieldset className="grid grid-cols-2 gap-2">
        <legend className="label">How would you like it?</legend>
        {([["collect", "Collect in store", "Free · Ilford Lane"], ["delivery", "UK delivery", "Added at checkout"]] as const).map(([value, label, hint]) => (
          <button type="button" key={value} onClick={() => setFulfilment(value)}
            className={`rounded-lg border p-3 text-left text-sm ${fulfilment === value ? "border-brand-600 bg-brand-50" : "border-gray-300"}`}>
            <span className="block font-semibold">{label}</span>
            <span className="text-gray-600">{hint}</span>
          </button>
        ))}
      </fieldset>
      <Submit disabled={!variantId} />
      <p className="text-center text-xs text-gray-500">Card, Apple Pay or Google Pay · Secure checkout by Stripe</p>
    </form>
  );
}
