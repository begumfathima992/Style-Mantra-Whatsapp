import Link from "next/link";
import { publicEnv } from "@/lib/public-env";
import { askShopLink } from "@/lib/links";
import { CATEGORIES } from "@/lib/types";

export function ShopHeader() {
  return (
    <header className="sticky top-0 z-10 border-b bg-white/95 backdrop-blur">
      <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3">
        <Link href="/" className="text-lg font-bold tracking-tight text-brand-700">{publicEnv.shopName}</Link>
        <a href={askShopLink("Hi Style Mantra!")} className="btn-wa btn-sm">WhatsApp us</a>
      </div>
      <nav className="mx-auto flex max-w-5xl gap-1 overflow-x-auto px-2 pb-2 text-sm">
        {CATEGORIES.map((c) => (
          <Link key={c} href={`/c/${c}`} className="whitespace-nowrap rounded-full border px-3 py-1 capitalize text-gray-700 hover:border-brand-500">
            {c}
          </Link>
        ))}
      </nav>
    </header>
  );
}

export function ShopFooter() {
  return (
    <footer className="mt-12 border-t bg-gray-50 px-4 py-8 text-center text-sm text-gray-600">
      <p className="font-semibold text-ink">{publicEnv.shopName}</p>
      <p>{publicEnv.shopAddress}</p>
      <p className="mt-3 space-x-4">
        <Link href="/join?ref=footer" className="underline">Get new arrivals on WhatsApp</Link>
        <Link href="/privacy" className="underline">Privacy</Link>
      </p>
    </footer>
  );
}
