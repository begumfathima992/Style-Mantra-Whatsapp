"use client";
import { useActionState } from "react";
import Link from "next/link";
import { askShopLink } from "@/lib/links";
import { CONSENT_TEXT } from "@/lib/consent";
import { joinList, type JoinState } from "./actions";

export function JoinForm({ refTag }: { refTag: string }) {
  const [state, action, pending] = useActionState<JoinState, FormData>(joinList, null);

  if (state?.ok) {
    return (
      <div className="card space-y-3 text-center">
        <p className="text-4xl">💐</p>
        <p className="text-lg font-semibold">You&apos;re on the list{state.name ? `, ${state.name}` : ""}!</p>
        <p className="text-gray-700">Save our number so our messages show up with our name.</p>
        <a href={askShopLink("Hi! I've just joined the Style Mantra new arrivals list.")} className="btn-wa w-full">Say hi on WhatsApp</a>
        <Link href="/?ref=join" className="block text-brand-700 underline">Browse the shop</Link>
      </div>
    );
  }

  return (
    <form action={action} className="card space-y-4">
      <input type="hidden" name="ref" value={refTag} />
      <div className="hidden" aria-hidden>
        <label>Website <input name="website" tabIndex={-1} autoComplete="off" /></label>
      </div>
      <div>
        <label className="label" htmlFor="name">Your name</label>
        <input id="name" name="name" className="input" autoComplete="given-name" required />
      </div>
      <div>
        <label className="label" htmlFor="phone">WhatsApp number</label>
        <input id="phone" name="phone" className="input" type="tel" inputMode="tel" autoComplete="tel" placeholder="07…" required />
      </div>
      <label className="flex items-start gap-3 rounded-lg bg-gray-50 p-3 text-sm">
        <input type="checkbox" name="consent" className="mt-0.5 h-5 w-5 shrink-0 accent-brand-600" required />
        <span>{CONSENT_TEXT}</span>
      </label>
      {state && !state.ok && <p className="text-sm text-red-600">{state.error}</p>}
      <button className="btn-primary w-full" disabled={pending}>{pending ? "Joining…" : "Join"}</button>
      <p className="text-xs text-gray-500">
        We only use your number for Style Mantra messages and never share it. See our <Link href="/privacy" className="underline">privacy notice</Link>.
      </p>
    </form>
  );
}
