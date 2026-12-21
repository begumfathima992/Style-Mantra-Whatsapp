import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { formatDateTime } from "@/lib/format";
import type { Customer } from "@/lib/types";
import { ImportForm } from "./ImportForm";
import { SubscribeToggle } from "./SubscribeToggle";

export const metadata = { title: "Customers" };

export default async function CustomersPage({ searchParams }: { searchParams: Promise<{ q?: string; show?: string; page?: string }> }) {
  const sp = await searchParams;
  const { supabase, staff } = await requireStaff();
  const page = Math.max(1, Number(sp.page) || 1);
  const PAGE = 50;
  let query = supabase.from("customers").select("*", { count: "exact" }).order("created_at", { ascending: false }).range((page - 1) * PAGE, page * PAGE - 1);
  if (sp.show === "in") query = query.eq("opted_in", true).is("opted_out_at", null);
  if (sp.show === "out") query = query.not("opted_out_at", "is", null);
  if (sp.q) {
    const q = sp.q.replace(/[%,()]/g, "");
    const digits = q.replace(/\D/g, "");
    query = digits.length >= 4 && digits.length === q.replace(/[\s+()-]/g, "").length
      ? query.ilike("phone_e164", `%${digits.slice(-9)}%`)
      : query.or(`name.ilike.%${q}%,email.ilike.%${q}%,description.ilike.%${q}%,demand.ilike.%${q}%`);
  }
  const [{ data, count }, { count: marketable }, { count: total }, { count: optedOut }] = await Promise.all([
    query,
    supabase.from("customers").select("id", { count: "exact", head: true }).eq("opted_in", true).is("opted_out_at", null),
    supabase.from("customers").select("id", { count: "exact", head: true }),
    supabase.from("customers").select("id", { count: "exact", head: true }).not("opted_out_at", "is", null),
  ]);
  const customers = (data ?? []) as Customer[];

  return (
    <div className="space-y-4">
      <div className="flex items-end justify-between">
        <h1 className="text-xl font-bold">Customers</h1>
        <p className="text-sm text-gray-600">
          <b>{total ?? 0}</b> customers · <b>{marketable ?? 0}</b> opted in · <b>{optedOut ?? 0}</b> opted out
        </p>
      </div>
      <ImportForm />
      <div className="card text-sm">
        Sign-up QR for the till: <Link href="/join-qr?ref=till" target="_blank" className="text-brand-700 underline">print poster</Link>
        {" · "}<Link href="/join-qr?ref=bag" target="_blank" className="text-brand-700 underline">bag insert</Link>
      </div>
      <form className="flex gap-2">
        <input name="q" defaultValue={sp.q} placeholder="Name, phone, email or notes" className="input" />
        <select name="show" defaultValue={sp.show ?? ""} className="input w-36">
          <option value="">Everyone</option>
          <option value="in">Opted in</option>
          <option value="out">Opted out</option>
        </select>
        <button className="btn-ghost btn-sm">Go</button>
      </form>
      <ul className="divide-y rounded-2xl border bg-white">
        {customers.length === 0 && <li className="p-3 text-sm text-gray-500">No customers match.</li>}
        {customers.map((c) => (
          <li key={c.id} className="flex items-center justify-between gap-3 p-3 text-sm">
            <div className="min-w-0">
              <p className="font-medium">{c.name || "—"}</p>
              <p className="text-gray-500">{c.phone_e164}{c.email ? ` · ${c.email}` : ""}</p>
              {c.description && <p className="truncate text-xs text-gray-500" title={c.description}>{c.description}</p>}
              {c.demand && <p className="truncate text-xs text-brand-700" title={c.demand}>Wants: {c.demand}</p>}
            </div>
            <div className="text-right">
              {c.opted_out_at ? (
                <span className="badge bg-red-100 text-red-700" title={formatDateTime(c.opted_out_at)}>Opted out</span>
              ) : c.opted_in ? (
                <span className="badge bg-green-100 text-green-800" title={`${c.opt_in_source ?? ""} ${c.opted_in_at ? formatDateTime(c.opted_in_at) : ""}`}>Opted in</span>
              ) : (
                <span className="badge bg-gray-100 text-gray-600">Orders only</span>
              )}
              <SubscribeToggle id={c.id} name={c.name} subscribed={!c.opted_out_at && c.opted_in} canResubscribe={staff.role === "owner"} />
              <Link href={`/admin/payment-link?phone=${encodeURIComponent(c.phone_e164)}&name=${encodeURIComponent(c.name)}`} className="mt-1 block text-xs text-brand-700 underline">
                Payment link
              </Link>
            </div>
          </li>
        ))}
      </ul>
      <div className="flex justify-between text-sm">
        {page > 1 ? <Link href={`?${new URLSearchParams({ ...sp, page: String(page - 1) } as Record<string, string>)}`} className="underline">← Prev</Link> : <span />}
        {(count ?? 0) > page * PAGE && <Link href={`?${new URLSearchParams({ ...sp, page: String(page + 1) } as Record<string, string>)}`} className="underline">Next →</Link>}
      </div>
    </div>
  );
}
