"use client";
import { useActionState } from "react";
import type { SaveState } from "../actions";
import type { BatchStats } from "@/lib/queue/batches";

type Action = (prev: SaveState) => Promise<SaveState>;

function Result({ state }: { state: SaveState }) {
  if (state?.notice) return <p className="rounded-lg bg-green-50 p-2 text-sm text-green-800">{state.notice}</p>;
  if (state?.error) return <p className="rounded-lg bg-red-50 p-2 text-sm text-red-800">{state.error}</p>;
  return null;
}

/** Shown right under the product form's Save button. */
export function WhatsAppActions({ code, sendTest, sendBatch, stats, testMode }: {
  code: string;
  sendTest: Action;
  /** Owner only; undefined for staff. */
  sendBatch?: Action;
  stats: BatchStats;
  testMode: boolean;
}) {
  const [testState, runTest, testing] = useActionState<SaveState>(sendTest, null);
  const [batchState, runBatch, sending] = useActionState<SaveState>(sendBatch ?? (async () => null), null);
  const next = Math.min(100, stats.remaining);
  return (
    <section className="card space-y-3">
      <h2 className="font-semibold">WhatsApp new-arrival message</h2>
      {testMode && (
        <p className="rounded-lg bg-amber-50 p-2 text-sm text-amber-900">
          <b>Test mode:</b> only your test number receives messages. Everyone else is skipped, not sent.
        </p>
      )}
      <form action={runTest} className="space-y-2">
        <button className="btn-primary w-full" disabled={testing}>
          {testing ? "Sending…" : "Send test to my WhatsApp"}
        </button>
        <p className="text-xs text-gray-600">Sends {code}&apos;s message (with the cover photo) to your own number now, even during quiet hours. Customers aren&apos;t messaged.</p>
        <Result state={testState} />
      </form>
      {sendBatch && (
        <form
          action={runBatch}
          onSubmit={(e) => {
            const msg = `Send ${code} to the next ${next} opted-in customer${next === 1 ? "" : "s"} (of ${stats.remaining} who haven't had it)?${testMode ? "\n\nTEST MODE: only your test number will actually receive it." : ""}\n\nOutside 9am–9pm they're queued for 9am.`;
            if (!confirm(msg)) e.preventDefault();
          }}
          className="space-y-2 border-t pt-3"
        >
          <p className="text-sm font-medium">Send to all customers (batches of 100)</p>
          <p className="text-sm text-gray-600">
            {stats.optedIn} opted in · {stats.sent} sent · {stats.waiting} waiting{stats.testSkipped ? ` · ${stats.testSkipped} skipped (test mode)` : ""} · <b>{stats.remaining} left</b>
          </p>
          <button className="btn-ghost w-full" disabled={sending || next === 0}>
            {sending ? "Sending batch…" : next === 0 ? "Everyone has had it" : `Send to next ${next} customers`}
          </button>
          <p className="text-xs text-gray-600">Owner only. Respects quiet hours and the daily WhatsApp limit.</p>
          <Result state={batchState} />
        </form>
      )}
    </section>
  );
}
