import { requireStaff } from "@/lib/auth";
import { formatDateTime } from "@/lib/format";
import { waMeLink } from "@/lib/links";
import { toWaDigits } from "@/lib/phone";

export const metadata = { title: "Inbox" };

/**
 * STUB. With Meta "coexistence", staff reply in the WhatsApp Business app on the shop phone
 * and this page is just a read-only log of what came in through the API.
 *
 * TODO(coexistence-fallback): if coexistence isn't available, the API owns the number and the
 * Business app can't be used. Then build this into a real inbox:
 *   - group inbound_messages by customer into threads, newest first, with unread counts
 *   - store our outbound replies too (add an outbound_messages table or reuse message_log)
 *   - reply box -> server action -> whatsapp().sendText() (only within 24h of their last message;
 *     outside the window, offer a template instead)
 *   - Supabase Realtime subscription on inbound_messages for live updates
 *   - media: download via GET /{media-id} with the access token, store in Storage
 */
export default async function InboxPage() {
  const { supabase } = await requireStaff();
  const { data } = await supabase
    .from("inbound_messages")
    .select("id, type, body, received_at, customer:customers(name, phone_e164)")
    .order("received_at", { ascending: false })
    .limit(50);
  const rows = (data ?? []) as unknown as { id: string; type: string; body: string | null; received_at: string; customer: { name: string; phone_e164: string } | null }[];

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">Inbox</h1>
      <p className="card bg-brand-50 text-sm">
        Reply to customers in the <b>WhatsApp Business app</b> on the shop phone as usual. This page only shows what
        arrived through the API (handy for spotting STOPs and “Reserve” taps).
      </p>
      <ul className="divide-y rounded-2xl border bg-white">
        {rows.map((m) => (
          <li key={m.id} className="p-3 text-sm">
            <div className="flex justify-between text-gray-500">
              <span>{m.customer?.name || m.customer?.phone_e164}</span>
              <span>{formatDateTime(m.received_at)}</span>
            </div>
            <p className="mt-1">{m.body ?? <i>[{m.type}]</i>}</p>
            {m.customer && <a className="text-xs text-wa underline" href={waMeLink(toWaDigits(m.customer.phone_e164), "")}>Open chat</a>}
          </li>
        ))}
      </ul>
      {rows.length === 0 && <p className="text-gray-500">Nothing yet.</p>}
    </div>
  );
}
