import { publicEnv } from "./public-env";

/** Add/overwrite ?ref= on any internal URL. */
export function withRef(pathOrUrl: string, ref: string | null | undefined): string {
  const url = new URL(pathOrUrl, publicEnv.siteUrl);
  if (ref) url.searchParams.set("ref", ref);
  return url.toString();
}

export function productUrl(code: string, ref: string): string {
  return withRef(`/p/${encodeURIComponent(code)}`, ref);
}

/** wa.me deep link to a number (digits) with prefilled text. */
export function waMeLink(numberDigits: string, text: string): string {
  return `https://wa.me/${numberDigits.replace(/\D/g, "")}?text=${encodeURIComponent(text)}`;
}

/** "Ask on WhatsApp" link to the shop number. */
export function askShopLink(text: string): string {
  return waMeLink(publicEnv.whatsappNumber, text);
}

/** Sanitise an incoming ?ref value. */
export function cleanRef(ref: unknown): string | null {
  if (typeof ref !== "string") return null;
  const r = ref.trim().slice(0, 64);
  return /^[\w.\-:]+$/.test(r) ? r : null;
}
