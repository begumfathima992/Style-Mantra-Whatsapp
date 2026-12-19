import Link from "next/link";
import Image from "next/image";
import { requireStaff } from "@/lib/auth";
import { formatPence } from "@/lib/format";
import { available, type ProductWithVariants } from "@/lib/types";

export const metadata = { title: "Products" };

export default async function ProductsPage({ searchParams }: { searchParams: Promise<{ q?: string; show?: string }> }) {
  const { q, show } = await searchParams;
  const { supabase } = await requireStaff();
  let query = supabase.from("products").select("*, variants(*)").order("created_at", { ascending: false }).limit(200);
  if (q) query = query.or(`name.ilike.%${q.replace(/[%,()]/g, "")}%,code.ilike.%${q.replace(/[%,()]/g, "")}%`);
  if (show === "drafts") query = query.eq("active", false);
  if (show === "live") query = query.eq("active", true);
  const { data } = await query;
  const products = (data ?? []) as ProductWithVariants[];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-xl font-bold">Products</h1>
        <Link href="/admin/products/new" className="btn-primary btn-sm">+ New product</Link>
      </div>
      <form className="flex gap-2">
        <input name="q" defaultValue={q} placeholder="Search name or SM-code" className="input" />
        <select name="show" defaultValue={show ?? ""} className="input w-32">
          <option value="">All</option>
          <option value="live">Live</option>
          <option value="drafts">Drafts</option>
        </select>
        <button className="btn-ghost btn-sm">Go</button>
      </form>
      <ul className="grid gap-3 sm:grid-cols-2">
        {products.map((p) => {
          const stock = p.variants.reduce((n, v) => n + available(v), 0);
          return (
            <li key={p.id}>
              <Link href={`/admin/products/${p.id}`} className="card flex gap-3 hover:border-brand-500">
                <div className="relative h-20 w-16 shrink-0 overflow-hidden rounded-lg bg-gray-100">
                  {p.images[0] && <Image src={p.images[0]} alt="" fill sizes="64px" className="object-cover" />}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-xs text-gray-500">
                    <span className="font-mono">{p.code}</span>
                    <span className={`badge ${p.active ? "bg-green-100 text-green-800" : "bg-gray-100 text-gray-600"}`}>{p.active ? "Live" : "Draft"}</span>
                    {p.wa_sync_error && <span className="badge bg-amber-100 text-amber-800">Catalogue error</span>}
                  </div>
                  <p className="truncate font-semibold">{p.name}</p>
                  <p className="text-sm text-gray-600">
                    {formatPence(p.price_pence)} · {stock} available · {p.category}
                  </p>
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
      {products.length === 0 && <p className="text-gray-500">No products yet.</p>}
    </div>
  );
}
