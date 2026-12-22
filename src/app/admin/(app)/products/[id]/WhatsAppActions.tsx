"use client";
import { useActionState, useEffect } from "react";
import { useRouter } from "next/navigation";
import type { SaveState } from "../actions";
import type { BatchCounts, BatchStats } from "@/lib/queue/batches";

type TestAction = (prev: SaveState) => Promise<SaveState>;
type BatchAction = (prev: SaveState, formData: FormData) => Promise<SaveState>;

function Result({ state }: { state: SaveState }) {
  if (state?.error) return <p className="rounded-lg bg-red-50 p-2 text-sm text-red-800">{state.error}</p>;
  if (state?.warning) return <p className="rounded-lg bg-amber-50 p-2 text-sm text-amber-900">{state.warning}</p>;
  if (state?.notice) return <p className="rounded-lg bg-green-50 p-2 text-sm text-green-800">{state.notice}</p>;
  return null;
}

function Counts({ c }: { c: BatchCounts }) {
  const parts = [
    `${c.sent} sent`,
    `${c.delivered} delivered`,
    c.held ? `${c.held} held by Meta, not delivered yet` : null,
    `${c.failed} failed`,
    c.waiting ? `${c.waiting} waiting` : null,
    c.testSkipped ? `${c.testSkipped} test mode (not messaged)` : null,
    c.stopped ? `${c.stopped} stopped` : null,
  ].filter(Boolean);
  return <>{parts.join(" · ")}</>;
}

function buttonLabel(s: BatchStats, sending: boolean, quiet: boolean): string {
  if (sending) return "Sending batch…";
  if (s.waiting > 0) return `${s.waiting} waiting`;
  if (s.everyoneSent) return "Everyone has had it";
  if (s.left === 0) return s.testMode ? "Test run finished: nobody left" : "Nobody left to send to";
  if (s.dailyLeft === 0) return `Daily limit reached (${s.dailyLimit} in 24 hours)`;
  if (quiet) return "Quiet hours: sending opens at 9am";
  return `Send to next ${s.nextSize} customers`;
}

/** Shown right under the product form's Save button. */
export function WhatsAppActions({ code, sendTest, sendBatch, stats, quietHours }: {
  code: string;
  sendTest: TestAction;
  /** Owner only; undefined for staff. */
  sendBatch?: BatchAction;
  stats: BatchStats;
  quietHours: boolean;
}) {
  const router = useRouter();
  const [testState, runTest, testing] = useActionState<SaveState>(sendTest, null);
  const [batchState, runBatch, sending] = useActionState<SaveState, FormData>(sendBatch ?? (async () => null), null);
  const s = stats;

  // While a batch is still going out, refresh so the button unlocks by itself when it's done.
  useEffect(() => {
    if (s.waiting === 0) return;
    const t = setInterval(() => router.refresh(), 20_000);
    return () => clearInterval(t);
  }, [s.waiting, router]);

  return (
    <section className="card space-y-3">
      <h2 className="font-semibold">WhatsApp new-arrival message</h2>
      {s.testMode && (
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
            const msg =
              `Send ${code} to exactly ${s.nextSize} customer${s.nextSize === 1 ? "" : "s"}?\n\n` +
              `${s.left} haven't had it yet; ${s.left - s.nextSize} will be left after this batch. ` +
              `The next batch won't start until you click again.` +
              (s.testMode ? "\n\nTEST MODE: only your test number will actually receive it. Nobody else is messaged." : "");
            if (!confirm(msg)) e.preventDefault();
          }}
          className="space-y-2 border-t pt-3"
        >
          <input type="hidden" name="expected" value={s.nextSize} />
          <p className="text-sm font-medium">Send to all customers, 100 at a time</p>
          <p className="text-sm text-gray-600">
            {s.optedIn} opted in · <Counts c={s} /> · <b>{s.left} left</b>
          </p>
          {s.lastBatch && (
            <p className="text-sm text-gray-600">
              Last batch ({s.lastBatch.size}): <Counts c={s.lastBatch} />
            </p>
          )}
          {s.stopReason && (
            <p className="rounded-lg bg-red-50 p-2 text-sm text-red-800">
              <b>Last batch was stopped:</b> {s.stopReason}. The unsent customers count as left. Sort it out in Meta before sending more.
            </p>
          )}
          <button className="btn-ghost w-full" disabled={sending || s.nextSize === 0 || quietHours}>
            {buttonLabel(s, sending, quietHours)}
          </button>
          <p className="text-xs text-gray-600">
            Owner only. One batch at a time: the button stays locked until the current batch has finished.
            Daily limit: {s.dailyLeft} of {s.dailyLimit} customers left in the last 24 hours. Marketing only goes out 9am to 9pm.
          </p>
          <Result state={batchState} />
        </form>
      )}
    </section>
  );
}
