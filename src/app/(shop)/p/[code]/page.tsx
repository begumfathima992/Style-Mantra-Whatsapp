import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { supabaseServer } from "@/lib/supabase/server";
import { formatPence } from "@/lib/format";
import { askShopLink, cleanRef } from "@/lib/links";
import { publicEnv } from "@/lib/public-env";
import { available, type ProductWithVariants } from "@/lib/types";
import { Gallery } from "./Gallery";
import { BuyBox } from "./BuyBox";

export const revalidate = 30;

async function getProduct(code: string) {
  const supabase = await supabaseServer();
  const { data } = await supabase.from("products").select("*, variants(*)").eq("code", code.toUpperCase()).eq("active", true).maybeSingle();
  return data as ProductWithVariants | null;
}

export async function generateMetadata({ params }: { params: Promise<{ code: string }> }): Promise<Metadata> {
  const { code } = await params;
  const p = await getProduct(code);
  if (!p) return { title: "Not found" };
  return {
    title: `${p.name} (${p.code})`,
    description: `${formatPence(p.price_pence)} · ${p.description.slice(0, 140)}`,
    openGraph: { title: `${p.name} — ${formatPence(p.price_pence)}`, images: p.images.slice(0, 1) },
  };
}

export default async function ProductPage({
  params,
  searchParams,
}: {
  params: Promise<{ code: string }>;
  searchParams: Promise<{ ref?: string; cancelled?: string; error?: string }>;
}) {
  const [{ code }, sp] = await Promise.all([params, searchParams]);
  const product = await getProduct(code);
  if (!product) notFound();
  const ref = cleanRef(sp.ref);
  const variants = product.variants
    .map((v) => ({ id: v.id, size: v.size, colour: v.colour, available: available(v) }))
    .sort((a, b) => a.size.localeCompare(b.size, "en", { numeric: true }));
  const soldOut = variants.every((v) => v.available === 0);

  return (
    <article className="grid gap-6 md:grid-cols-2">
      <Gallery images={product.images} alt={product.name} />
      <div className="space-y-4">
        <div>
          <p className="font-mono text-xs text-gray-500">{product.code}</p>
          <h1 className="text-2xl font-bold">{product.name}</h1>
          <p className="mt-1 text-xl font-semibold text-brand-700">{formatPence(product.price_pence)}</p>
        </div>
        {sp.cancelled && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">Payment cancelled — your item wasn&apos;t charged. You can try again below.</p>}
        {sp.error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{sp.error}</p>}
        <BuyBox productCode={product.code} variants={variants} ref_={ref} soldOut={soldOut} />
        <a href={askShopLink(`Hi, I'm interested in ${product.code}`)} className="btn-wa w-full">
          Ask on WhatsApp
        </a>
        {product.description && <p className="whitespace-pre-line text-gray-700">{product.description}</p>}
        <p className="text-sm text-gray-500">
          Collect free from {publicEnv.shopName}, {publicEnv.shopAddress} — or choose UK delivery at checkout.
        </p>
      </div>
    </article>
  );
}
