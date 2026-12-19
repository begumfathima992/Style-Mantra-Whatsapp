import { requireStaff } from "@/lib/auth";
import { available, type ProductWithVariants } from "@/lib/types";
import { PaymentLinkForm, type PickerProduct } from "./PaymentLinkForm";

export const metadata = { title: "Create payment link" };

export default async function PaymentLinkPage({ searchParams }: { searchParams: Promise<{ phone?: string; name?: string }> }) {
  const sp = await searchParams;
  const { supabase } = await requireStaff();
  const { data } = await supabase.from("products").select("*, variants(*)").eq("active", true).order("code", { ascending: false }).limit(500);
  const products: PickerProduct[] = ((data ?? []) as ProductWithVariants[]).map((p) => ({
    id: p.id,
    code: p.code,
    name: p.name,
    price_pence: p.price_pence,
    image: p.images[0] ?? null,
    variants: p.variants.map((v) => ({ id: v.id, label: `${v.size}${v.colour ? ` / ${v.colour}` : ""}`, available: available(v) })),
  }));
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">Create payment link</h1>
      <p className="text-sm text-gray-600">For customers ordering by WhatsApp chat. Creates an unpaid order, holds the stock, and gives you a Stripe link to send.</p>
      <PaymentLinkForm products={products} defaultPhone={sp.phone ?? ""} defaultName={sp.name ?? ""} />
    </div>
  );
}
