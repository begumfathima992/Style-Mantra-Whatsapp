"use client";
import { useActionState } from "react";
import type { SaveState } from "../actions";

export function TestSendButton({ action }: { action: (prev: SaveState) => Promise<SaveState> }) {
  const [state, run, pending] = useActionState<SaveState>(action, null);
  return (
    <form action={run} className="mt-2 space-y-2">
      <button className="btn-ghost btn-sm" disabled={pending}>
        {pending ? "Sending…" : "Send test to my number"}
      </button>
      {state?.notice && <p className="rounded-lg bg-green-50 p-2 text-green-800">{state.notice}</p>}
      {state?.error && <p className="rounded-lg bg-red-50 p-2 text-red-800">{state.error}</p>}
    </form>
  );
}
