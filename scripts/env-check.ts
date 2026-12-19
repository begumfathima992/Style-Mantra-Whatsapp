/**
 * npm run env:check [-- path/to/envfile]
 * Lists keys that are still empty in .env.local (or the given file). Prints key NAMES only,
 * never values. Placeholders like "sk_test_..." count as empty. Exits 1 if a required key is missing.
 */
import { existsSync, readFileSync } from "node:fs";
import { parse } from "dotenv";

const file = process.argv[2] ?? ".env.local";
if (!existsSync(file)) {
  console.error(`${file} not found. Create it from .env.example.`);
  process.exit(1);
}
const env = parse(readFileSync(file));
const isEmpty = (k: string) => {
  const v = (env[k] ?? "").trim();
  return v === "" || /\.\.\.$/.test(v) || /^(changeme|todo|paste[-_ ]?here)$/i.test(v);
};

const live = (env.WHATSAPP_MODE ?? "live") === "live";
const groups: Array<{ title: string; keys: string[]; required: boolean }> = [
  {
    title: "Required to run the app",
    required: true,
    keys: [
      "NEXT_PUBLIC_SITE_URL", "NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY",
      "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_DB_SCHEMA", "NEXT_PUBLIC_WHATSAPP_NUMBER",
      "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "CRON_SECRET",
    ],
  },
  {
    title: live ? "Required because WHATSAPP_MODE=live" : "Needed before switching WHATSAPP_MODE to live",
    required: live,
    keys: ["WA_PHONE_NUMBER_ID", "WA_BUSINESS_ACCOUNT_ID", "WA_ACCESS_TOKEN", "WA_APP_SECRET", "WA_VERIFY_TOKEN"],
  },
  { title: "Optional (catalogue sync, template upload, seed)", required: false,
    keys: ["META_CATALOG_ID", "META_APP_ID", "SEED_STAFF_EMAIL", "SEED_STAFF_PASSWORD", "SEED_TEST_PHONE"] },
];

let missingRequired = 0;
console.log(`Checking ${file} (names only)\n`);
for (const g of groups) {
  const empty = g.keys.filter(isEmpty);
  if (g.required) missingRequired += empty.length;
  console.log(`${g.title}: ${empty.length ? "" : "all set"}`);
  for (const k of empty) console.log(`  - ${k}`);
}
if (env.SUPABASE_DB_SCHEMA && env.SUPABASE_DB_SCHEMA !== "style_mantra") {
  console.log("\n! SUPABASE_DB_SCHEMA must be style_mantra");
  missingRequired++;
}
console.log(missingRequired ? `\n${missingRequired} required key(s) still empty.` : "\nAll required keys are set.");
process.exit(missingRequired ? 1 : 0);
