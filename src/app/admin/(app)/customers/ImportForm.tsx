"use client";
import { useActionState } from "react";
import { importCustomers, type ImportState } from "./actions";

export function ImportForm() {
  const [state, action, pending] = useActionState<ImportState, FormData>(importCustomers, null);
  return (
    <details className="card">
      <summary className="cursor-pointer font-semibold">Import customers from CSV</summary>
      <form action={action} className="mt-3 space-y-3 text-sm">
        <p className="text-gray-600">
          Columns: <code>name</code>, <code>phone</code>, <code>opted_in</code> (yes/no), optional <code>opted_in_at</code>, <code>source</code>.
          Only rows with <code>opted_in = yes</code> are imported. Anyone who replied STOP is never re-added.
        </p>
        <input type="file" name="file" accept=".csv,text/csv" required className="block w-full text-sm" />
        <label className="flex items-start gap-2">
          <input type="checkbox" name="confirm" className="mt-0.5 h-4 w-4 accent-brand-600" required />
          <span>I confirm every opted-in row agreed to receive WhatsApp marketing from Style Mantra, and we can show when and how.</span>
        </label>
        <button className="btn-primary btn-sm" disabled={pending}>{pending ? "Importing…" : "Import"}</button>
        {state && (
          <div className={`rounded-lg p-3 ${state.ok ? "bg-green-50 text-green-800" : "bg-red-50 text-red-700"}`}>
            <p className="font-medium">{state.message}</p>
            {state.details?.map((d) => <p key={d}>{d}</p>)}
          </div>
        )}
      </form>
    </details>
  );
}
