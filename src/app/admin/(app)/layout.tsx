import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { signOut } from "../actions";

const NAV = [
  ["/admin", "Home"],
  ["/admin/orders", "Orders"],
  ["/admin/payment-link", "Pay link"],
  ["/admin/products", "Products"],
  ["/admin/broadcasts", "Sends"],
  ["/admin/customers", "Customers"],
  ["/admin/inbox", "Inbox"],
] as const;

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const { staff } = await requireStaff();
  return (
    <div className="min-h-dvh bg-gray-50 pb-20">
      <header className="sticky top-0 z-10 border-b bg-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3">
          <Link href="/admin" className="font-bold text-brand-700">Style Mantra · Staff</Link>
          <form action={signOut} className="flex items-center gap-3 text-sm text-gray-500">
            <span className="hidden sm:inline">{staff.name}{staff.role === "owner" ? " · owner" : ""}</span>
            <button className="underline">Sign out</button>
          </form>
        </div>
        <nav className="mx-auto flex max-w-5xl gap-1 overflow-x-auto px-2 pb-2 text-sm">
          {NAV.map(([href, label]) => (
            <Link key={href} href={href} className="whitespace-nowrap rounded-lg px-3 py-1.5 font-medium text-gray-700 hover:bg-brand-50 hover:text-brand-700">
              {label}
            </Link>
          ))}
        </nav>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-5">{children}</main>
    </div>
  );
}
