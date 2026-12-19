import Link from "next/link";
import { askShopLink } from "@/lib/links";

export const metadata = { title: "Thank you" };

export default async function SuccessPage({ searchParams }: { searchParams: Promise<{ order?: string }> }) {
  const { order } = await searchParams;
  const code = /^SM-\d+$/.test(order ?? "") ? order : null;
  return (
    <div className="mx-auto max-w-md space-y-4 py-10 text-center">
      <p className="text-5xl">🎉</p>
      <h1 className="text-2xl font-bold">Thank you!</h1>
      {code && <p className="text-lg">Your order number is <span className="font-mono font-bold">{code}</span></p>}
      <p className="text-gray-700">We&apos;re confirming your payment now. You&apos;ll get a WhatsApp message from us with your order details shortly.</p>
      <a href={askShopLink(code ? `Hi, I've just placed order ${code}` : "Hi, I've just placed an order")} className="btn-wa w-full">Message us on WhatsApp</a>
      <Link href="/?ref=checkout_success" className="block text-brand-700 underline">Keep shopping</Link>
    </div>
  );
}
