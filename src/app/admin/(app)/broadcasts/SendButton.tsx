"use client";
import { useState, useTransition } from "react";
import { sendBroadcast } from "./actions";

export function SendButton({ id, audience, disabled }: { id: string; audience: number; disabled: boolean }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; message: string } | null>(null);
  return (
    <div>
      <button className="btn-wa btn-sm" disabled={disabled || pending || audience === 0}
        onClick={() => confirm(`Send this to ${audience} customers on WhatsApp?`) && start(async () => setMsg(await sendBroadcast(id)))}>
        {pending ? "Queuing…" : `Send to ${audience} customers`}
      </button>
      {msg && <p className={`mt-1 text-sm ${msg.ok ? "text-green-700" : "text-red-600"}`}>{msg.message}</p>}
    </div>
  );
}
