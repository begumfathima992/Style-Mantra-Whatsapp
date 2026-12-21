/**
 * Parse the shop's customer spreadsheet (CUSTOMER NAME, PHONE, EMAIL, DESCRIPTION, DEMAND).
 * Pure functions, no I/O: used by scripts/import-customers.ts and the tests.
 */

export type PhoneResult =
  | { ok: true; e164: string; note?: string }
  | { ok: false; reason: string };

const UK_MOBILE = /^\+447\d{9}$/;

/** One candidate number -> E.164, conservatively. Digits-only numbers are treated as UK. */
function one(raw: string): PhoneResult {
  let s = raw.trim().replace(/\(0\)/g, "").replace(/[\s\-().]/g, "");
  if (!s) return { ok: false, reason: "blank" };
  if (/[a-z]/i.test(s)) return { ok: false, reason: "not a phone number (contains letters)" };
  if (s.startsWith("00")) s = "+" + s.slice(2);
  if (s.startsWith("+")) {
    if (s.startsWith("+440")) s = "+44" + s.slice(4);
  } else if (!/^\d+$/.test(s)) {
    return { ok: false, reason: "unexpected characters" };
  } else if (/^44\d{10}$/.test(s)) {
    s = "+" + s; // 447700900123
  } else if (/^0\d{10}$/.test(s)) {
    s = "+44" + s.slice(1); // 07700900123
  } else if (/^[1-9]\d{9}$/.test(s)) {
    s = "+44" + s; // 7700900123: Excel dropped the leading 0
  } else if (s.length < 10 || (s.startsWith("0") && s.length < 11)) {
    return { ok: false, reason: "too short for a UK number" };
  } else {
    return { ok: false, reason: "too long / unknown format (add +country code)" };
  }
  if (!/^\+[1-9]\d{7,14}$/.test(s)) return { ok: false, reason: "invalid number" };
  if (s.startsWith("+44")) {
    if (s.length !== 13) return { ok: false, reason: "wrong length for a UK number" };
    if (!UK_MOBILE.test(s)) return { ok: false, reason: "UK landline (WhatsApp needs a mobile)" };
  }
  return { ok: true, e164: s };
}

/** A PHONE cell, which may hold several numbers ("07700 900123, 020 7946 0000"). Prefers a mobile. */
export function normalisePhoneCell(cell: unknown): PhoneResult {
  if (cell === null || cell === undefined) return { ok: false, reason: "blank" };
  const text = typeof cell === "number" ? String(Math.trunc(cell)) : String(cell);
  if (!text.trim()) return { ok: false, reason: "blank" };
  const parts = text.split(/[,/;]|\bor\b|&/i).map((p) => p.trim()).filter(Boolean);
  const results = parts.map(one);
  const good = results.find((r) => r.ok);
  if (!good) return results[0] ?? { ok: false, reason: "blank" };
  return parts.length > 1 ? { ...good, note: `used 1 of ${parts.length} numbers in the cell` } : good;
}

export interface ImportRow {
  row: number; // spreadsheet row number (header = 1)
  phone: string;
  name: string;
  email: string | null;
  description: string | null;
  demand: string | null;
  note?: string;
}

export interface ParseResult {
  valid: ImportRow[];
  invalid: Array<{ row: number; reason: string; maskedRaw: string }>;
  duplicates: Array<{ row: number; firstRow: number }>;
  /** EMAIL cells that weren't an email: kept in description instead of being lost. */
  emailsMovedToNotes: number;
  missingColumns: string[];
}

const COLUMNS = ["CUSTOMER NAME", "PHONE", "EMAIL", "DESCRIPTION", "DEMAND"] as const;

const clean = (v: unknown, max: number) => {
  const s = v === null || v === undefined ? "" : String(v).replace(/\s+/g, " ").trim();
  return s ? s.slice(0, max) : null;
};

/** Show only the shape and last 3 digits: never log full numbers. */
export function maskRaw(v: unknown): string {
  const s = v === null || v === undefined ? "" : String(v);
  const digits = s.replace(/\D/g, "");
  if (!digits) return s.trim() ? "(text)" : "(blank)";
  return "•".repeat(Math.max(0, digits.length - 3)) + digits.slice(-3);
}

export function parseCustomerRows(rows: unknown[][]): ParseResult {
  const header = (rows[0] ?? []).map((h) => String(h ?? "").trim().toUpperCase());
  const idx = Object.fromEntries(COLUMNS.map((c) => [c, header.indexOf(c)])) as Record<(typeof COLUMNS)[number], number>;
  const missingColumns = (["CUSTOMER NAME", "PHONE"] as const).filter((c) => idx[c] < 0);
  const out: ParseResult = { valid: [], invalid: [], duplicates: [], emailsMovedToNotes: 0, missingColumns };
  if (missingColumns.length) return out;

  const seen = new Map<string, ImportRow>();
  rows.slice(1).forEach((r, i) => {
    const row = i + 2;
    const cell = r[idx.PHONE];
    const phone = normalisePhoneCell(cell);
    if (!phone.ok) {
      out.invalid.push({ row, reason: phone.reason, maskedRaw: maskRaw(cell) });
      return;
    }
    let email = idx.EMAIL >= 0 ? clean(r[idx.EMAIL], 500) : null;
    let description = idx.DESCRIPTION >= 0 ? clean(r[idx.DESCRIPTION], 1000) : null;
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      description = `${description ? description + " | " : ""}From EMAIL column: ${email}`.slice(0, 1000);
      email = null;
      out.emailsMovedToNotes++;
    }
    const rec: ImportRow = {
      row,
      phone: phone.e164,
      name: clean(r[idx["CUSTOMER NAME"]], 120) ?? "",
      email: email?.toLowerCase().slice(0, 200) ?? null,
      description,
      demand: idx.DEMAND >= 0 ? clean(r[idx.DEMAND], 1000) : null,
      ...(phone.note ? { note: phone.note } : {}),
    };
    const first = seen.get(rec.phone);
    if (first) {
      out.duplicates.push({ row, firstRow: first.row });
      // keep the first row, but fill any gaps from the duplicate
      first.name ||= rec.name;
      first.email ??= rec.email;
      first.description ??= rec.description;
      first.demand ??= rec.demand;
      return;
    }
    seen.set(rec.phone, rec);
    out.valid.push(rec);
  });
  return out;
}
