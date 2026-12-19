"use client";
import { useActionState, useState } from "react";
import Image from "next/image";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { PRODUCT_BUCKET } from "@/lib/db";
import { parsePounds } from "@/lib/format";
import { CATEGORIES, type ProductWithVariants } from "@/lib/types";
import { saveProduct, type SaveState } from "./actions";

type VariantRow = { id?: string; size: string; colour: string; stock: string; reserved: number };

const SIZE_PRESETS = ["XS", "S", "M", "L", "XL", "XXL"];
const MAX_PHOTO_BYTES = 8 * 1024 * 1024;

export function ProductForm({ product }: { product?: ProductWithVariants }) {
  const [state, action, pending] = useActionState<SaveState, FormData>(saveProduct, null);
  const [name, setName] = useState(product?.name ?? "");
  const [description, setDescription] = useState(product?.description ?? "");
  const [price, setPrice] = useState(product ? (product.price_pence / 100).toFixed(2) : "");
  const [category, setCategory] = useState(product?.category ?? "everyday");
  const [images, setImages] = useState<string[]>(product?.images ?? []);
  const [active, setActive] = useState(product?.active ?? false);
  const [send, setSend] = useState<"now" | "combined" | "none">("combined");
  const [variants, setVariants] = useState<VariantRow[]>(
    product?.variants.map((v) => ({ id: v.id, size: v.size, colour: v.colour, stock: String(v.stock), reserved: v.reserved })) ?? [
      { size: "M", colour: "", stock: "1", reserved: 0 },
    ],
  );
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const firstPublish = active && !product?.published_at;

  async function onFiles(files: FileList | null) {
    if (!files?.length) return;
    setUploading(true);
    setUploadError(null);
    const supabase = supabaseBrowser();
    const urls: string[] = [];
    for (const file of Array.from(files)) {
      // WhatsApp headers + catalogue only accept JPEG/PNG. iOS converts HEIC to JPEG for this accept list.
      if (!["image/jpeg", "image/png"].includes(file.type)) {
        setUploadError(`${file.name}: please use a JPEG or PNG photo`);
        continue;
      }
      if (file.size > MAX_PHOTO_BYTES) {
        setUploadError(`${file.name} is over 8 MB`);
        continue;
      }
      const ext = file.type === "image/png" ? "png" : "jpg";
      const path = `products/${crypto.randomUUID()}.${ext}`;
      const { error } = await supabase.storage.from(PRODUCT_BUCKET).upload(path, file, { contentType: file.type, cacheControl: "31536000" });
      if (error) {
        setUploadError(error.message);
        continue;
      }
      urls.push(supabase.storage.from(PRODUCT_BUCKET).getPublicUrl(path).data.publicUrl);
    }
    setImages((prev) => [...prev, ...urls].slice(0, 10));
    setUploading(false);
  }

  const pricePence = parsePounds(price);
  const payload = JSON.stringify({
    id: product?.id,
    name,
    description,
    price_pence: pricePence ?? 0,
    category,
    images,
    active,
    send,
    variants: variants.map((v) => ({ id: v.id, size: v.size, colour: v.colour, stock: Number(v.stock || 0) })),
  });

  const updateVariant = (i: number, patch: Partial<VariantRow>) =>
    setVariants((vs) => vs.map((v, j) => (j === i ? { ...v, ...patch } : v)));

  return (
    <form action={action} className="space-y-5">
      <input type="hidden" name="payload" value={payload} />

      <section className="card space-y-4">
        <div>
          <label className="label" htmlFor="name">Name</label>
          <input id="name" className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Emerald embroidered anarkali" required />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label" htmlFor="price">Price (£)</label>
            <input id="price" className="input" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="65" required />
            {price && pricePence === null && <p className="mt-1 text-xs text-red-600">Use a number like 65 or 64.99</p>}
          </div>
          <div>
            <label className="label" htmlFor="category">Category</label>
            <select id="category" className="input capitalize" value={category} onChange={(e) => setCategory(e.target.value as typeof category)}>
              {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
        </div>
        <div>
          <label className="label" htmlFor="description">Description</label>
          <textarea id="description" rows={4} className="input" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Fabric, length, what's included (dupatta, trousers)…" />
        </div>
      </section>

      <section className="card space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">Photos</h2>
          <span className="text-xs text-gray-500">First photo is the cover &amp; WhatsApp image</span>
        </div>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
          {images.map((url, i) => (
            <div key={url} className="relative aspect-[3/4] overflow-hidden rounded-lg bg-gray-100">
              <Image src={url} alt="" fill sizes="120px" className="object-cover" />
              <div className="absolute inset-x-0 bottom-0 flex justify-between bg-black/50 p-1 text-xs text-white">
                <button type="button" disabled={i === 0} onClick={() => setImages((im) => [im[i]!, ...im.filter((_, j) => j !== i)])}>
                  {i === 0 ? "Cover" : "Make cover"}
                </button>
                <button type="button" onClick={() => setImages((im) => im.filter((_, j) => j !== i))} aria-label="Remove photo">✕</button>
              </div>
            </div>
          ))}
          <label className="flex aspect-[3/4] cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed border-gray-300 text-sm text-gray-500">
            {uploading ? "Uploading…" : "+ Add photos"}
            <input type="file" accept="image/jpeg,image/png" multiple className="sr-only" onChange={(e) => onFiles(e.target.files)} disabled={uploading} />
          </label>
        </div>
        {uploadError && <p className="text-sm text-red-600">{uploadError}</p>}
      </section>

      <section className="card space-y-3">
        <h2 className="font-semibold">Sizes &amp; stock</h2>
        {variants.map((v, i) => (
          <div key={v.id ?? i} className="grid grid-cols-[1fr_1fr_5rem_2rem] items-end gap-2">
            <div>
              {i === 0 && <span className="label">Size</span>}
              <input className="input" list="sizes" value={v.size} onChange={(e) => updateVariant(i, { size: e.target.value })} required />
            </div>
            <div>
              {i === 0 && <span className="label">Colour</span>}
              <input className="input" value={v.colour} onChange={(e) => updateVariant(i, { colour: e.target.value })} placeholder="optional" />
            </div>
            <div>
              {i === 0 && <span className="label">Stock</span>}
              <input className="input" inputMode="numeric" value={v.stock} onChange={(e) => updateVariant(i, { stock: e.target.value.replace(/\D/g, "") })} />
            </div>
            <button type="button" className="pb-3 text-gray-400 hover:text-red-600 disabled:opacity-30" disabled={variants.length === 1 || v.reserved > 0}
              title={v.reserved > 0 ? `${v.reserved} held for unpaid orders` : "Remove"} onClick={() => setVariants((vs) => vs.filter((_, j) => j !== i))}>
              ✕
            </button>
            {v.reserved > 0 && <p className="col-span-4 -mt-1 text-xs text-amber-700">{v.reserved} held for unpaid orders</p>}
          </div>
        ))}
        <datalist id="sizes">{SIZE_PRESETS.map((s) => <option key={s} value={s} />)}</datalist>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-ghost btn-sm" onClick={() => setVariants((vs) => [...vs, { size: "", colour: "", stock: "1", reserved: 0 }])}>+ Add size</button>
          {variants.length === 1 && !variants[0]?.id && (
            <button type="button" className="btn-ghost btn-sm" onClick={() => setVariants(["S", "M", "L", "XL"].map((size) => ({ size, colour: "", stock: "1", reserved: 0 })))}>
              Use S–XL
            </button>
          )}
        </div>
      </section>

      <section className="card space-y-3">
        <label className="flex items-center gap-3">
          <input type="checkbox" className="h-5 w-5 accent-brand-600" checked={active} onChange={(e) => setActive(e.target.checked)} />
          <span>
            <span className="font-semibold">Published</span>
            <span className="block text-sm text-gray-500">Visible in the shop and the WhatsApp catalogue</span>
          </span>
        </label>
        {firstPublish && (
          <fieldset className="space-y-2 rounded-xl bg-brand-50 p-3">
            <legend className="sr-only">Send to customers</legend>
            <p className="text-sm font-semibold">Send to customers on WhatsApp?</p>
            {([
              ["combined", "Add to today's combined send", "One message for everything added today. You press send on the Sends page."],
              ["now", "Send now", "New-arrival message to all opted-in customers straight away."],
              ["none", "Don't send", "Just publish quietly."],
            ] as const).map(([value, label, hint]) => (
              <label key={value} className="flex gap-2">
                <input type="radio" name="send_choice" className="mt-1 accent-brand-600" checked={send === value} onChange={() => setSend(value)} />
                <span className="text-sm"><span className="font-medium">{label}</span><span className="block text-gray-600">{hint}</span></span>
              </label>
            ))}
          </fieldset>
        )}
      </section>

      {state?.error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{state.error}</p>}
      {state?.notice && <p className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{state.notice}</p>}

      <div className="sticky bottom-3">
        <button className="btn-primary w-full shadow-lg" disabled={pending || uploading || pricePence === null}>
          {pending ? "Saving…" : firstPublish ? "Publish" : "Save"}
        </button>
      </div>
    </form>
  );
}
