"use client";
import { setSubscribed } from "./actions";

export function SubscribeToggle({ id, name, subscribed, canResubscribe }: { id: string; name: string; subscribed: boolean; canResubscribe: boolean }) {
  if (!subscribed && !canResubscribe) return null;
  return (
    <form
      action={setSubscribed.bind(null, id, !subscribed)}
      onSubmit={(e) => {
        const msg = subscribed
          ? `Unsubscribe ${name || "this customer"}? They won't get any more new-arrival messages.`
          : `Re-subscribe ${name || "this customer"}? Only do this if they asked to get messages again.`;
        if (!confirm(msg)) e.preventDefault();
      }}
    >
      <button className="mt-1 text-xs text-gray-600 underline">{subscribed ? "Unsubscribe" : "Re-subscribe"}</button>
    </form>
  );
}
