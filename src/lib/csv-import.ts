import Papa from "papaparse";
import { toE164 } from "./phone";

export interface CsvCandidate {
  name: string;
  phone: string; // E.164
  optedInAt: string | null;
  source: string | null;
}

export interface CsvParseResult {
  candidates: CsvCandidate[];
  skippedNoConsent: number;
  skippedBadPhone: number;
  duplicatesInFile: number;
  missingColumns: string[];
}

const TRUTHY = new Set(["yes", "y", "true", "1", "opted in", "opted_in", "x", "✓", "✔"]);
const pick = (headers: string[], ...names: string[]) => headers.find((h) => names.includes(h.trim().toLowerCase().replace(/[\s-]+/g, "_")));

/**
 * Parse a customer CSV. Only rows with an explicit consent column set to yes/true/1 are kept.
 * Expected columns (case-insensitive): name, phone (or mobile/whatsapp), opted_in (or consent/marketing),
 * optional opted_in_at (date) and source.
 */
export function parseCustomerCsv(text: string): CsvParseResult {
  const parsed = Papa.parse<Record<string, string>>(text.replace(/^﻿/, ""), { header: true, skipEmptyLines: "greedy" });
  const headers = parsed.meta.fields ?? [];
  const col = {
    name: pick(headers, "name", "full_name", "customer", "customer_name", "first_name"),
    phone: pick(headers, "phone", "mobile", "whatsapp", "number", "phone_number", "phone_e164", "whatsapp_number"),
    consent: pick(headers, "opted_in", "opt_in", "consent", "marketing", "marketing_consent", "whatsapp_consent"),
    at: pick(headers, "opted_in_at", "consent_date", "opt_in_date", "date"),
    source: pick(headers, "source", "opt_in_source"),
  };
  const missingColumns = (["phone", "consent"] as const).filter((k) => !col[k]);
  const result: CsvParseResult = { candidates: [], skippedNoConsent: 0, skippedBadPhone: 0, duplicatesInFile: 0, missingColumns };
  if (missingColumns.length) return result;

  const seen = new Set<string>();
  for (const row of parsed.data) {
    if (!TRUTHY.has((row[col.consent!] ?? "").trim().toLowerCase())) {
      result.skippedNoConsent++;
      continue;
    }
    const phone = toE164(row[col.phone!] ?? "");
    if (!phone) {
      result.skippedBadPhone++;
      continue;
    }
    if (seen.has(phone)) {
      result.duplicatesInFile++;
      continue;
    }
    seen.add(phone);
    const at = col.at ? new Date(row[col.at] ?? "") : null;
    result.candidates.push({
      name: (col.name ? row[col.name] ?? "" : "").trim().slice(0, 80),
      phone,
      optedInAt: at && !isNaN(at.getTime()) ? at.toISOString() : null,
      source: col.source ? (row[col.source] ?? "").trim().slice(0, 60) || null : null,
    });
  }
  return result;
}
