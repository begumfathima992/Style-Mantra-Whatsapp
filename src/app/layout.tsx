import type { Metadata, Viewport } from "next";
import { publicEnv } from "@/lib/public-env";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL(publicEnv.siteUrl),
  title: { default: `${publicEnv.shopName} — Asian & modest fashion, Ilford Lane`, template: `%s · ${publicEnv.shopName}` },
  description: "Party, bridal, Eid and everyday Asian & modest fashion from our shop on Ilford Lane, London. Order on WhatsApp.",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#962456" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-GB">
      <body className="min-h-dvh">{children}</body>
    </html>
  );
}
