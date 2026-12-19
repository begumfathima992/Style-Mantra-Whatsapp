import { publicEnv } from "@/lib/public-env";

export const metadata = { title: "Privacy" };

// Plain-English starter notice. Have it checked against your actual practices before go-live.
export default function PrivacyPage() {
  return (
    <div className="prose mx-auto max-w-2xl space-y-3 text-gray-800">
      <h1 className="text-2xl font-bold">Privacy notice</h1>
      <p>{publicEnv.shopName}, {publicEnv.shopAddress}, is the controller of the personal data described here.</p>
      <h2 className="text-lg font-semibold">What we collect and why</h2>
      <ul className="list-disc pl-5">
        <li><b>Orders:</b> your name, phone number, delivery address and what you bought, to fulfil your order and send order updates on WhatsApp (contract).</li>
        <li><b>New arrivals list:</b> your name and WhatsApp number, only if you tick the box, to send you marketing messages (consent).</li>
        <li><b>Payments</b> are handled by Stripe; we never see your full card details.</li>
      </ul>
      <h2 className="text-lg font-semibold">Unsubscribing</h2>
      <p>Reply <b>STOP</b> to any of our WhatsApp messages and we&apos;ll stop messaging you. Reply <b>START</b> to rejoin.</p>
      <h2 className="text-lg font-semibold">Who we share with</h2>
      <p>Meta (WhatsApp) to deliver messages, Stripe for payments, Supabase and Vercel to host our systems. We never sell your data.</p>
      <h2 className="text-lg font-semibold">Your rights</h2>
      <p>You can ask to see, correct or delete your data by messaging us on WhatsApp or in store. You can also complain to the ICO (ico.org.uk).</p>
    </div>
  );
}
