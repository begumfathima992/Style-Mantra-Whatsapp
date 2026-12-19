import Link from "next/link";
import { supabaseServer } from "@/lib/supabase/server";
import { ProductGrid } from "@/components/ProductGrid";
import type { Product } from "@/lib/types";

export const revalidate = 60;

export default async function Home({ searchParams }: { searchParams: Promise<{ ref?: string }> }) {
  const { ref } = await searchParams;
  const supabase = await supabaseServer();
  const { data } = await supabase
    .from("products")
    .select("id, code, name, price_pence, images")
    .eq("active", true)
    .order("published_at", { ascending: false })
    .limit(24);
  return (
    <div className="space-y-6">
      <section className="rounded-2xl bg-brand-50 p-5">
        <h1 className="text-2xl font-bold">New in at Style Mantra</h1>
        <p className="mt-1 text-gray-700">Party, bridal, Eid &amp; everyday wear from our shop on Ilford Lane.</p>
        <Link href="/join?ref=home" className="btn-wa btn-sm mt-3">Get new arrivals on WhatsApp</Link>
      </section>
      <ProductGrid products={(data ?? []) as Product[]} refTag={ref ? `home_${ref}` : "home"} />
    </div>
  );
}
