/**
 * Normalise a phone number to E.164. Defaults to UK for local formats.
 *   "07700 900123" -> "+447700900123"
 *   "447700900123" -> "+447700900123" (WhatsApp webhook format)
 *   "+44 (0)7700 900123" -> "+447700900123"
 * Returns null if it can't be made valid.
 */
export function toE164(raw: string, defaultCountry: "GB" = "GB"): string | null {
  if (!raw) return null;
  let s = raw.trim().replace(/\(0\)/g, "").replace(/[\s\-().]/g, "");
  if (s.startsWith("00")) s = "+" + s.slice(2);
  if (!s.startsWith("+")) {
    if (defaultCountry === "GB" && /^0\d{9,10}$/.test(s)) s = "+44" + s.slice(1);
    else if (/^44\d{9,10}$/.test(s)) s = "+" + s;
    else if (/^[1-9]\d{7,14}$/.test(s)) s = "+" + s; // already international without +
    else return null;
  }
  if (s.startsWith("+440")) s = "+44" + s.slice(4);
  if (!/^\+[1-9]\d{7,14}$/.test(s)) return null;
  if (s.startsWith("+44") && s.length !== 13) return null; // UK numbers are +44 + 10 digits
  return s;
}

/** wa.me wants digits only */
export function toWaDigits(e164: string): string {
  return e164.replace(/\D/g, "");
}

export function maskPhone(e164: string): string {
  return e164.length > 6 ? e164.slice(0, 5) + "•••" + e164.slice(-3) : e164;
}
