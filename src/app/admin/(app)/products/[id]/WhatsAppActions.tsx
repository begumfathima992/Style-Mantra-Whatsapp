"use client";
import { useActionState } from "react";
import type { SaveState } from "../actions";

type Action = (prev: SaveState) => Promise<SaveState>;

function Result({ state }: { state: SaveState }) {
  if (state?.notice) return <p className="rounded-lg bg-green-50 p-2 text-sm text-green-800">{state.notice}</p>;
  if (state?.error) return <p className="rounded-lg bg-red-50 p-2 text-sm text-red-800">{state.error}</p>;
  return null;
}

/** Shown right under the product form's Save button. */
export function WhatsAppActions({ code, sendTest, sendNow, customerCount }: {
  code: string;
  sendTest: Action;
  /** Owner only; undefined for staff. */
  sendNow?: Action;
  customerCount: number;
}) {
  const [testState, runTest, testing] = useActionState<SaveState>(sendTest, null);
  const [nowState, runNow, sending] = useActionState<SaveState>(sendNow ?? (async () => null), null);
  return (
    <section className="card space-y-3">
      <h2 className="font-semibold">WhatsApp new-arrival message</h2>
      <form action={runTest} className="space-y-2">
        <button className="btn-primary w-full" disabled={testing}>
          {testing ? "Sending…" : "Send test to my WhatsApp"}
        </button>
        <p className="text-xs text-gray-600">Sends {code}&apos;s message (with the cover photo) to your own number now, even during quiet hours. Customers aren&apos;t messaged.</p>
        <Result state={testState} />
      </form>
      {sendNow && (
        <form
          action={runNow}
          onSubmit={(e) => {
            if (!confirm(`Send ${code} to ${customerCount} opted-in customer${customerCount === 1 ? "" : "s"} now? This ignores quiet hours (9pm–9am) and can't be undone.`)) e.preventDefault();
          }}
          className="space-y-2 border-t pt-3"
        >
          <button className="btn-ghost w-full" disabled={sending}>
            {sending ? "Sending to customers…" : `Send to customers now (${customerCount})`}
          </button>
          <p className="text-xs text-gray-600">Owner only. Sends straight away instead of waiting for 9am.</p>
          <Result state={nowState} />
        </form>
      )}
    </section>
  );
}
