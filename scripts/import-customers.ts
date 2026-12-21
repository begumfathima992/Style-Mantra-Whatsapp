/**
 * Import the shop's existing customer list (xlsx) into style_mantra.customers.
 *
 *   npm run customers:import -- "<file.xlsx>"            # DRY RUN (default): summary only, writes nothing
 *   npm run customers:import -- "<file.xlsx>" --commit   # write to Supabase
 *
 * Columns: CUSTOMER NAME, PHONE (required), EMAIL, DESCRIPTION, DEMAND. Other columns are ignored.
 * Everyone imported is opted in (owner confirmed they agreed to WhatsApp messages), EXCEPT anyone
 * who previously replied STOP: an opt-out always wins. Existing details are never overwritten,
 * only filled in where empty. Never prints full phone numbers.
 */
import readXlsxFile from "read-excel-file/node";
import { adminClient } from "./lib";
import { parseCustomerRows } from "../src/lib/customer-import";
import { maskPhone } from "../src/lib/phone";

const SOURCE = "existing customer list 2026-12";
const WORDING = "Existing Style Mantra customer; the owner confirmed they agreed to receive WhatsApp messages from Style Mantra (customer list imported 2026-12).";

const args = process.argv.slice(2);
const commit = args.includes("--commit");
const file = args.find((a) => !a.startsWith("--"));
if (!file) {
  console.error('Usage: npm run customers:import -- "<file.xlsx>" [--commit]');
  process.exit(2);
}

const rows = (await readXlsxFile(file)) as unknown[][]; // first sheet
const parsed = parseCustomerRows(rows);
if (parsed.missingColumns.length) throw new Error(`Missing column(s): ${parsed.missingColumns.join(", ")}`);

type Existing = { id: string; phone_e164: string; name: string; opted_in: boolean; opted_out_at: string | null; email?: string | null; description?: string | null; demand?: string | null };
const db = adminClient();
const existing = new Map<string, Existing>();
const phones = parsed.valid.map((v) => v.phone);
for (let i = 0; i < phones.length; i += 200) {
  const { data, error } = await db.from("customers").select("*").in("phone_e164", phones.slice(i, i + 200));
  if (error) throw error;
  for (const c of (data ?? []) as Existing[]) existing.set(c.phone_e164, c);
}

const toInsert = parsed.valid.filter((v) => !existing.has(v.phone));
const optedOut = parsed.valid.filter((v) => existing.get(v.phone)?.opted_out_at);
const toOptIn = parsed.valid.filter((v) => { const e = existing.get(v.phone); return e && !e.opted_out_at && !e.opted_in; });
const alreadyIn = parsed.valid.filter((v) => { const e = existing.get(v.phone); return e && !e.opted_out_at && e.opted_in; });

// ── summary (no full numbers)
const byReason = new Map<string, Array<{ row: number; maskedRaw: string }>>();
for (const i of parsed.invalid) byReason.set(i.reason, [...(byReason.get(i.reason) ?? []), i]);
console.log(`\n${commit ? "IMPORT" : "DRY RUN (nothing written)"}: ${file.split("/").pop()}`);
console.log(`Rows in sheet:             ${rows.length - 1}`);
console.log(`Valid, unique numbers:     ${parsed.valid.length}`);
console.log(`  new customers:           ${toInsert.length}`);
console.log(`  already opted in:        ${alreadyIn.length}  (details filled in where empty)`);
console.log(`  existing, will opt in:   ${toOptIn.length}`);
console.log(`  previously sent STOP:    ${optedOut.length}  (skipped: opt-out wins)`);
console.log(`Duplicates in the file:    ${parsed.duplicates.length}  (rows ${parsed.duplicates.map((d) => `${d.row}→${d.firstRow}`).join(", ") || "-"})`);
console.log(`Cells with several numbers: ${parsed.valid.filter((v) => v.note).length}  (used the mobile)`);
console.log(`EMAIL cells kept as notes: ${parsed.emailsMovedToNotes}  (not an email address; saved in description)`);
console.log(`Invalid / skipped:         ${parsed.invalid.length}`);
for (const [reason, list] of [...byReason].sort((a, b) => b[1].length - a[1].length)) {
  console.log(`  ${String(list.length).padStart(3)} × ${reason}: rows ${list.map((l) => `${l.row} (${l.maskedRaw})`).join(", ")}`);
}
console.log(`With email: ${parsed.valid.filter((v) => v.email).length}, description: ${parsed.valid.filter((v) => v.description).length}, demand: ${parsed.valid.filter((v) => v.demand).length}`);

if (!commit) {
  console.log("\nDry run only. Re-run with --commit to write to Supabase.");
  process.exit(0);
}

// ── write
const probe = await db.from("customers").select("email, description, demand").limit(1);
if (probe.error) throw new Error(`The customers table is missing the new columns. Run supabase/migrations/20261221000000_style_mantra_customer_details.sql in the SQL Editor first. (${probe.error.message})`);

const now = new Date().toISOString();
const consent = { opted_in: true, opted_in_at: now, opt_in_source: SOURCE, opt_in_wording: WORDING };
let inserted = 0, updated = 0;
for (let i = 0; i < toInsert.length; i += 200) {
  const chunk = toInsert.slice(i, i + 200).map((v) => ({ phone_e164: v.phone, name: v.name, email: v.email, description: v.description, demand: v.demand, ...consent }));
  const { error } = await db.from("customers").upsert(chunk, { onConflict: "phone_e164", ignoreDuplicates: true });
  if (error) throw error;
  inserted += chunk.length;
}
for (const v of [...alreadyIn, ...toOptIn]) {
  const e = existing.get(v.phone)!;
  const fill = {
    ...(e.name ? {} : { name: v.name }),
    ...(e.email ? {} : v.email ? { email: v.email } : {}),
    ...(e.description ? {} : v.description ? { description: v.description } : {}),
    ...(e.demand ? {} : v.demand ? { demand: v.demand } : {}),
    ...(e.opted_in ? {} : consent),
  };
  if (Object.keys(fill).length === 0) continue;
  const { error } = await db.from("customers").update(fill).eq("id", e.id).is("opted_out_at", null);
  if (error) throw new Error(`Update failed for ${maskPhone(v.phone)}: ${error.message}`);
  updated++;
}
console.log(`\nDone: ${inserted} added, ${updated} updated, ${optedOut.length} skipped (opted out).`);
