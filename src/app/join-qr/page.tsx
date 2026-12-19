import QRCode from "qrcode";
import { publicEnv } from "@/lib/public-env";
import { cleanRef } from "@/lib/links";
import { PrintButton } from "./PrintButton";

export const metadata = { title: "Printable QR — join on WhatsApp" };

/** Printable A5/A4 poster for the till. /join-qr?ref=till (or window, bag, flyer…) */
export default async function JoinQrPage({ searchParams }: { searchParams: Promise<{ ref?: string }> }) {
  const ref = cleanRef((await searchParams).ref) ?? "till";
  const url = `${publicEnv.siteUrl}/join?ref=${ref}`;
  const svg = await QRCode.toString(url, { type: "svg", margin: 1, errorCorrectionLevel: "M", color: { dark: "#1f1a1c", light: "#ffffff" } });
  return (
    <main className="mx-auto flex min-h-dvh max-w-[148mm] flex-col items-center justify-center gap-6 p-8 text-center print:p-0">
      <h1 className="text-4xl font-bold text-brand-700">{publicEnv.shopName}</h1>
      <p className="text-2xl font-semibold">See new arrivals first on WhatsApp</p>
      <div className="w-72" dangerouslySetInnerHTML={{ __html: svg }} />
      <p className="text-lg">Scan with your phone camera to join</p>
      <p className="text-sm text-gray-600">Reply STOP any time to unsubscribe</p>
      <p className="font-mono text-xs text-gray-400">{url}</p>
      <PrintButton />
    </main>
  );
}
