/**
 * Seed sample products into style_mantra (+ optionally a staff login and a test customer).
 *   npm run seed
 * Writes ONLY to schema style_mantra. Safe to re-run: products are matched by name.
 * Photos are picsum.photos placeholders: replace with real photos in /admin.
 * Set SEED_SAMPLE_PRODUCTS=false to skip the sample products (e.g. on production).
 */
import { addStaff, adminClient, findOrCreateUser } from "./lib";

const db = adminClient();

const img = (seed: string, n = 2) => Array.from({ length: n }, (_, i) => `https://picsum.photos/seed/${seed}-${i}/900/1200.jpg`);
const sizes = (stock: Record<string, number>) => Object.entries(stock).map(([size, s]) => ({ size, colour: "", stock: s }));

const PRODUCTS = [
  { name: "Emerald Embroidered Anarkali", category: "party", price_pence: 6500, description: "Floor-length georgette anarkali with gold zari embroidery. Comes with churidar and net dupatta.", images: img("sm-anarkali", 3), variants: sizes({ S: 2, M: 3, L: 2, XL: 1 }) },
  { name: "Blush Bridal Lehenga Set", category: "bridal", price_pence: 34900, description: "Heavy hand-embellished lehenga with can-can, blouse and double dupatta. Made-to-measure blouse available — ask on WhatsApp.", images: img("sm-lehenga", 3), variants: sizes({ "UK 8": 1, "UK 10": 1, "UK 12": 1, "UK 14": 1 }) },
  { name: "Ivory Chikankari Kurta", category: "everyday", price_pence: 3200, description: "Lightweight cotton kurta with Lucknowi chikankari. Pairs with jeans or palazzos.", images: img("sm-chikan"), variants: sizes({ S: 4, M: 6, L: 5, XL: 3, XXL: 2 }) },
  { name: "Midnight Velvet Abaya", category: "eid", price_pence: 5800, description: "Soft velvet open abaya with pearl cuff detail. Matching hijab included.", images: img("sm-abaya"), variants: [{ size: "52", colour: "Navy", stock: 3 }, { size: "54", colour: "Navy", stock: 3 }, { size: "56", colour: "Navy", stock: 2 }, { size: "54", colour: "Black", stock: 4 }] },
  { name: "Mustard Sharara Suit", category: "eid", price_pence: 7500, description: "Short kurti with flared sharara and gota-work dupatta.", images: img("sm-sharara"), variants: sizes({ S: 2, M: 2, L: 2 }) },
  { name: "Printed Lawn 3-Piece (Unstitched)", category: "sale", price_pence: 2200, description: "Digital-print lawn shirt, cambric trousers and chiffon dupatta. Was £35.", images: img("sm-lawn"), variants: sizes({ "One size": 12 }) },
];

async function main() {
  const products = process.env.SEED_SAMPLE_PRODUCTS === "false" ? [] : PRODUCTS;
  for (const p of products) {
    const { variants, ...row } = p;
    const { data: existing } = await db.from("products").select("id").eq("name", p.name).maybeSingle();
    let id = existing?.id as string | undefined;
    if (!id) {
      const { data, error } = await db.from("products").insert({ ...row, active: true, published_at: new Date().toISOString() }).select("id, code").single();
      if (error) throw error;
      id = data.id;
      console.log(`+ ${data.code} ${p.name}`);
    } else {
      console.log(`= ${p.name} (exists)`);
    }
    for (const v of variants) {
      const { error } = await db.from("variants").upsert({ product_id: id, ...v }, { onConflict: "product_id,size,colour", ignoreDuplicates: true });
      if (error) throw error;
    }
  }

  const email = process.env.SEED_STAFF_EMAIL;
  const password = process.env.SEED_STAFF_PASSWORD;
  if (email && password) {
    const role = process.env.SEED_STAFF_ROLE === "staff" ? "staff" : "owner";
    const { user, created } = await findOrCreateUser(db, email, password);
    await addStaff(db, user.id, role, email.split("@")[0]!);
    console.log(created ? `staff login created: ${email} (${role})` : `staff: ${email} already had an account (password unchanged), added as ${role}`);
  }

  const phone = process.env.SEED_TEST_PHONE;
  if (phone) {
    const e164 = phone.startsWith("+") ? phone : `+${phone.replace(/^0/, "44")}`;
    await db.from("customers").upsert(
      { phone_e164: e164, name: "Test Customer", opted_in: true, opted_in_at: new Date().toISOString(), opt_in_source: "seed", opted_out_at: null },
      { onConflict: "phone_e164" },
    );
    console.log(`test customer: ${e164} (opted in)`);
  }
}

main().then(() => console.log("done"), (e) => { console.error(e); process.exit(1); });
