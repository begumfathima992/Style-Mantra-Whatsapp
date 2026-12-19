/**
 * Submit templates/whatsapp/*.json to Meta for approval.
 *   npm run templates:submit              # all
 *   npm run templates:submit -- new_arrival --dry-run
 *   TEMPLATE_SITE_URL=https://your-domain npm run templates:submit -- new_arrival order_ready_v2
 *
 * - Rewrites the example domain (stylemantra.co.uk) to NEXT_PUBLIC_SITE_URL's host
 * - For new_arrival, uploads an example header image (HEADER_EXAMPLE_IMAGE path, default
 *   scripts/header-example.jpg) via the Resumable Upload API to get a header_handle
 * Needs: WA_ACCESS_TOKEN, WA_BUSINESS_ACCOUNT_ID, META_APP_ID, WA_GRAPH_VERSION
 */
import { config } from "dotenv";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";

config({ path: ".env.local" });
config();

const v = process.env.WA_GRAPH_VERSION ?? "v23.0";
const token = process.env.WA_ACCESS_TOKEN!;
const waba = process.env.WA_BUSINESS_ACCOUNT_ID!;
const appId = process.env.META_APP_ID;
// The "Shop now" button URL is baked into the approved template, so it must be the public
// https domain, never localhost. TEMPLATE_SITE_URL overrides NEXT_PUBLIC_SITE_URL for this.
const site = new URL(process.env.TEMPLATE_SITE_URL || process.env.NEXT_PUBLIC_SITE_URL || "https://stylemantra.co.uk");
if (site.protocol !== "https:" || /^(localhost|127\.|0\.0\.0\.0)/.test(site.hostname)) {
  throw new Error(`Template button domain must be a public https URL, got ${site.origin}. Set TEMPLATE_SITE_URL=https://your-domain`);
}
const args = process.argv.slice(2);
const dry = args.includes("--dry-run");
const only = args.filter((a) => !a.startsWith("--"));

async function uploadHeaderExample(): Promise<string> {
  if (!appId) throw new Error("META_APP_ID is required to upload the example header image");
  const file = process.env.HEADER_EXAMPLE_IMAGE ?? "scripts/header-example.jpg";
  const bytes = await readFile(file);
  const start = await fetch(`https://graph.facebook.com/${v}/${appId}/uploads?file_name=${path.basename(file)}&file_length=${bytes.length}&file_type=image/jpeg&access_token=${token}`, { method: "POST" });
  const { id } = (await start.json()) as { id: string };
  const up = await fetch(`https://graph.facebook.com/${v}/${id}`, { method: "POST", headers: { Authorization: `OAuth ${token}`, file_offset: "0" }, body: bytes });
  const { h } = (await up.json()) as { h: string };
  if (!h) throw new Error("Header upload failed");
  return h;
}

const dir = "templates/whatsapp";
for (const f of (await readdir(dir)).filter((f) => f.endsWith(".json"))) {
  const name = f.replace(/\.json$/, "");
  if (only.length && !only.includes(name)) continue;
  let text = await readFile(path.join(dir, f), "utf8");
  text = text.replaceAll("https://stylemantra.co.uk/", `${site.origin}/`);
  const tpl = JSON.parse(text);
  if (name === "new_arrival" && !dry) {
    const header = tpl.components.find((c: { type: string }) => c.type === "HEADER");
    header.example.header_handle = [await uploadHeaderExample()];
  }
  if (dry) {
    console.log(JSON.stringify(tpl, null, 2));
    continue;
  }
  const res = await fetch(`https://graph.facebook.com/${v}/${waba}/message_templates`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(tpl),
  });
  console.log(name, res.status, JSON.stringify(await res.json()));
}
