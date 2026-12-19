import { notFound } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { ProductGrid } from "@/components/ProductGrid";
import type { Product } from "@/lib/types";

/** Landing page for a combined new-arrivals WhatsApp send: everything published that day (UK time). */
export default async function NewOnDatePage({ params, searchParams }: { params: Promise<{ date: string }>; searchParams: Promise<{ ref?: string }> }) {
  const { date } = await params;
  const { ref } = await searchParams;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) notFound();
  // Window wide enough to cover BST/GMT; refine by London date below.
  const from = new Date(`${date}T00:00:00Z`);
  from.setUTCHours(-1);
  const to = new Date(`${date}T23:59:59Z`);
  const supabase = await supabaseServer();
  const { data } = await supabase
    .from("products")
    .select("id, code, name, price_pence, images, published_at")
    .eq("active", true)
    .gte("published_at", from.toISOString())
    .lte("published_at", to.toISOString())
    .order("published_at");
  const londonDay = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date(iso));
  const products = ((data ?? []) as Product[]).filter((p) => p.published_at && londonDay(p.published_at) === date);
  const pretty = new Intl.DateTimeFormat("en-GB", { dateStyle: "full", timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`));
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">New in · {pretty}</h1>
      <ProductGrid products={products} refTag={ref ?? `new_${date}`} />
    </div>
  );
}
