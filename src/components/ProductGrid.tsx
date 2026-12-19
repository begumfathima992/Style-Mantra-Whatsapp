import Link from "next/link";
import Image from "next/image";
import { formatPence } from "@/lib/format";
import type { Product } from "@/lib/types";

export function ProductGrid({ products, refTag }: { products: Pick<Product, "id" | "code" | "name" | "price_pence" | "images">[]; refTag: string }) {
  if (products.length === 0) return <p className="py-12 text-center text-gray-500">Nothing here yet — check back soon.</p>;
  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
      {products.map((p, i) => (
        <li key={p.id}>
          <Link href={`/p/${p.code}?ref=${encodeURIComponent(refTag)}`} className="group block">
            <div className="relative aspect-[3/4] overflow-hidden rounded-xl bg-gray-100">
              {p.images[0] && (
                <Image src={p.images[0]} alt={p.name} fill sizes="(max-width: 640px) 50vw, 25vw" className="object-cover transition group-hover:scale-105" priority={i < 4} />
              )}
            </div>
            <p className="mt-2 line-clamp-2 text-sm font-medium">{p.name}</p>
            <p className="text-sm text-gray-600">{formatPence(p.price_pence)}</p>
          </Link>
        </li>
      ))}
    </ul>
  );
}
