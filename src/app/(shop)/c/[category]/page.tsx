import { notFound } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { ProductGrid } from "@/components/ProductGrid";
import { CATEGORIES, type Category, type Product } from "@/lib/types";

export const revalidate = 60;

export async function generateMetadata({ params }: { params: Promise<{ category: string }> }) {
  const { category } = await params;
  return { title: `${category[0]?.toUpperCase()}${category.slice(1)} wear` };
}

export default async function CategoryPage({ params }: { params: Promise<{ category: string }> }) {
  const { category } = await params;
  if (!CATEGORIES.includes(category as Category)) notFound();
  const supabase = await supabaseServer();
  const { data } = await supabase
    .from("products")
    .select("id, code, name, price_pence, images")
    .eq("active", true)
    .eq("category", category)
    .order("published_at", { ascending: false });
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold capitalize">{category}</h1>
      <ProductGrid products={(data ?? []) as Product[]} refTag={`c_${category}`} />
    </div>
  );
}
