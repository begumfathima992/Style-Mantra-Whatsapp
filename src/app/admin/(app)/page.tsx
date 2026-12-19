import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { londonDate } from "@/lib/format";

export const metadata = { title: "Staff" };

export default async function AdminHome() {
  const { supabase, staff } = await requireStaff();
  const since = new Date(Date.now() - 86_400_000).toISOString();
  const head = { count: "exact" as const, head: true };
  const [toPack, unpaid, draft, optedIn, failed] = await Promise.all([
    supabase.from("orders").select("id", head).in("status", ["paid", "ready"]),
    supabase.from("orders").select("id", head).eq("status", "pending"),
    supabase.from("broadcasts").select("product_ids").eq("status", "draft").eq("for_date", londonDate()).maybeSingle(),
    supabase.from("customers").select("id", head).eq("opted_in", true).is("opted_out_at", null),
    supabase.from("message_queue").select("id", head).eq("status", "failed").gte("created_at", since),
  ]);
  const tiles = [
    { href: "/admin/orders", label: "Orders to do", value: toPack.count ?? 0 },
    { href: "/admin/orders?status=pending", label: "Awaiting payment", value: unpaid.count ?? 0 },
    { href: "/admin/broadcasts", label: "In today's send", value: (draft.data?.product_ids as string[] | undefined)?.length ?? 0 },
    { href: "/admin/customers?show=in", label: "Opted-in customers", value: optedIn.count ?? 0 },
  ];
  return (
    <div className="space-y-5">
      <h1 className="text-xl font-bold">Hi {staff.name.split(" ")[0]} 👋</h1>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {tiles.map((t) => (
          <Link key={t.href} href={t.href} className="card hover:border-brand-500">
            <p className="text-3xl font-bold">{t.value}</p>
            <p className="text-sm text-gray-600">{t.label}</p>
          </Link>
        ))}
      </div>
      {(failed.count ?? 0) > 0 && (
        <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{failed.count} WhatsApp message(s) failed in the last 24h. Check Orders / Sends for details.</p>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Link href="/admin/payment-link" className="btn-primary">Create payment link</Link>
        <Link href="/admin/products/new" className="btn-ghost">Add new product</Link>
      </div>
    </div>
  );
}
