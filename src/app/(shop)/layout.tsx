import { ShopFooter, ShopHeader } from "@/components/ShopChrome";

export default function ShopLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <ShopHeader />
      <main className="mx-auto max-w-5xl px-4 py-5">{children}</main>
      <ShopFooter />
    </>
  );
}
