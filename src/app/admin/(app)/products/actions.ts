"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireStaff } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { syncProductToCatalog } from "@/lib/catalog";
import { enqueueBroadcast } from "@/lib/queue/enqueue";
import { kickQueue, runQueue } from "@/lib/queue/run";
import { isQuietHours } from "@/lib/queue/process";
import { env } from "@/lib/env";
import { whatsapp, WhatsAppApiError } from "@/lib/whatsapp";
import { sendNewArrivalTest, TestSendError } from "@/lib/whatsapp/test-send";
import { londonDate } from "@/lib/format";
import type { Broadcast, Product, Variant } from "@/lib/types";
import { productInput } from "./schema";

export type SaveState = { error?: string; notice?: string } | null;

export async function saveProduct(_prev: SaveState, formData: FormData): Promise<SaveState> {
  const { supabase, user } = await requireStaff();
  let raw: unknown;
  try {
    raw = JSON.parse(String(formData.get("payload")));
  } catch {
    return { error: "Couldn't read the form. Please try again." };
  }
  const parsed = productInput.safeParse(raw);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid product" };
  const input = parsed.data;
  if (input.active && input.images.length === 0) return { error: "Add at least one photo before publishing." };

  const dupes = new Set<string>();
  for (const v of input.variants) {
    const key = `${v.size.toLowerCase()}|${v.colour.toLowerCase()}`;
    if (dupes.has(key)) return { error: `Size ${v.size} ${v.colour} is listed twice.` };
    dupes.add(key);
  }

  // ── product row
  let before: Product | null = null;
  if (input.id) {
    const { data } = await supabase.from("products").select("*").eq("id", input.id).single<Product>();
    before = data;
    if (!before) return { error: "Product not found" };
  }
  const firstPublish = input.active && !before?.published_at;
  const row = {
    name: input.name,
    description: input.description,
    price_pence: input.price_pence,
    category: input.category,
    images: input.images,
    active: input.active,
    ...(firstPublish ? { published_at: new Date().toISOString() } : {}),
  };
  const { data: saved, error } = input.id
    ? await supabase.from("products").update(row).eq("id", input.id).select().single<Product>()
    : await supabase.from("products").insert(row).select().single<Product>();
  if (error || !saved) return { error: error?.message ?? "Save failed" };

  // ── variants: upsert kept rows, delete removed rows (unless stock is held)
  const { data: existing } = await supabase.from("variants").select("*").eq("product_id", saved.id);
  const keepIds = new Set(input.variants.map((v) => v.id).filter(Boolean));
  for (const old of (existing ?? []) as Variant[]) {
    if (keepIds.has(old.id)) continue;
    if (old.reserved > 0) return { error: `Size ${old.size} has items held for unpaid orders, so it can't be removed yet.` };
    await supabase.from("variants").delete().eq("id", old.id);
  }
  for (const v of input.variants) {
    const held = (existing as Variant[] | null)?.find((e) => e.id === v.id)?.reserved ?? 0;
    if (v.stock < held) return { error: `Size ${v.size}: stock can't go below ${held} (held for unpaid orders).` };
    const values = { product_id: saved.id, size: v.size, colour: v.colour, stock: v.stock };
    const { error: vErr } = v.id
      ? await supabase.from("variants").update(values).eq("id", v.id)
      : await supabase.from("variants").insert(values);
    if (vErr) return { error: `Size ${v.size}: ${vErr.message}` };
  }

  // ── WhatsApp: catalogue sync, then (first publish only) new-arrival send
  let notice = "Saved.";
  if (saved.active || before?.active) {
    const sync = await syncProductToCatalog(supabaseAdmin(), saved.id);
    notice += sync.ok ? " Synced to WhatsApp catalogue." : ` Catalogue sync failed: ${sync.error}`;
  }
  if (firstPublish && input.send !== "none") {
    notice += " " + (await scheduleNewArrival(saved.id, input.send, user.id));
  }

  revalidatePath("/admin/products");
  revalidatePath(`/p/${saved.code}`);
  if (!input.id) redirect(`/admin/products/${saved.id}?saved=1`);
  return { notice };
}

async function scheduleNewArrival(productId: string, mode: "now" | "combined", userId: string): Promise<string> {
  const db = supabaseAdmin();
  const today = londonDate();
  if (mode === "combined") {
    const { data: draft } = await db.from("broadcasts").select("*").eq("for_date", today).eq("status", "draft").maybeSingle<Broadcast>();
    if (draft) {
      if (!draft.product_ids.includes(productId)) {
        await db.from("broadcasts").update({ product_ids: [...draft.product_ids, productId] }).eq("id", draft.id);
      }
    } else {
      await db.from("broadcasts").insert({ product_ids: [productId], for_date: today, created_by: userId, status: "draft" });
    }
    return "Added to today's combined send — send it from the Sends page.";
  }
  const { data: bc, error } = await db
    .from("broadcasts")
    .insert({ product_ids: [productId], for_date: today, created_by: userId, status: "queued" })
    .select()
    .single<Broadcast>();
  if (error || !bc) return `Couldn't queue the send: ${error?.message}`;
  const n = await enqueueBroadcast(db, bc.id);
  kickQueue();
  return isQuietHours(new Date())
    ? `New-arrival message queued for ${n} customers. It's quiet hours (9pm–9am), so it goes out at 9am. Use "Send test to my number" to check it now.`
    : `New-arrival message queued for ${n} customers. Sending now.`;
}

/** Admin: send this product's new_arrival to WA_TEST_RECIPIENT right now (no queue, no quiet hours). */
export async function sendTestToMe(productId: string, _prev: SaveState): Promise<SaveState> {
  await requireStaff();
  const e = env();
  if (!e.WA_TEST_RECIPIENT) return { error: "Set WA_TEST_RECIPIENT (your WhatsApp number) in the server environment first." };
  try {
    const res = await sendNewArrivalTest(supabaseAdmin(), whatsapp(), {
      phone: e.WA_TEST_RECIPIENT,
      product: { id: productId },
      template: e.WA_TEMPLATE_NEW_ARRIVAL,
      language: e.WA_TEMPLATE_LANGUAGE,
    });
    return { notice: `Test sent to ${res.request.to}: Meta ${res.messageStatus ?? "accepted"} (${res.messageId}).` };
  } catch (err) {
    if (err instanceof TestSendError) return { error: err.message };
    if (err instanceof WhatsAppApiError) return { error: `Meta refused it: ${err.message}` };
    console.error("[sendTestToMe]", err);
    return { error: "Test send failed. Check the server logs." };
  }
}

export async function resyncCatalog(productId: string) {
  await requireStaff();
  await syncProductToCatalog(supabaseAdmin(), productId);
  revalidatePath(`/admin/products/${productId}`);
}

/**
 * Owner only: send this product's new-arrival message to customers right now, outside quiet
 * hours. Uses its queued messages if there are any; otherwise queues them first. Refuses if
 * customers were already sent this product, so nobody gets it twice.
 */
export async function sendToCustomersNow(productId: string, _prev: SaveState): Promise<SaveState> {
  const { user } = await requireStaff({ role: "owner" });
  const db = supabaseAdmin();
  const { data: product } = await db.from("products").select("id, code, active, images").eq("id", productId).single<Product>();
  if (!product?.active || product.images.length === 0) return { error: "Publish the product with a photo first." };

  const jobsFor = async () => {
    const { data: bcs } = await db.from("broadcasts").select("id").contains("product_ids", [productId]);
    const ids = (bcs ?? []).map((b) => b.id);
    if (ids.length === 0) return [];
    const { data } = await db.from("message_queue").select("id, status").in("broadcast_id", ids).eq("template", "new_arrival");
    return (data ?? []) as { id: string; status: string }[];
  };

  let jobs = await jobsFor();
  if (!jobs.some((j) => j.status === "queued")) {
    if (jobs.some((j) => j.status === "sent")) return { error: `${product.code} was already sent to customers.` };
    const { data: bc, error } = await db
      .from("broadcasts")
      .insert({ product_ids: [productId], for_date: londonDate(), created_by: user.id, status: "queued" })
      .select()
      .single<Broadcast>();
    if (error || !bc) return { error: `Couldn't queue the send: ${error?.message}` };
    await enqueueBroadcast(db, bc.id);
    jobs = await jobsFor();
  }
  const queued = jobs.filter((j) => j.status === "queued").map((j) => j.id);
  if (queued.length === 0) return { error: "No opted-in customers to send to." };

  const r = await runQueue(50_000, { jobIds: queued });
  revalidatePath("/admin/broadcasts");
  const parts = [`${r.sent} sent`, r.skipped && `${r.skipped} skipped (opted out)`, r.retried && `${r.retried} will retry`, r.failed && `${r.failed} failed`].filter(Boolean);
  return r.sent || r.skipped || r.retried || r.failed
    ? { notice: `${product.code} to customers: ${parts.join(", ")}. Details on the Sends page.` }
    : { error: "Nothing was sent: those messages are already being sent." };
}
