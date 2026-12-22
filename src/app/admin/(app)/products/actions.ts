"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireStaff } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { syncProductToCatalog } from "@/lib/catalog";
import { batchConfig, runQueue } from "@/lib/queue/run";
import { BatchError, enqueueNextBatch, productBatchStats, SupabaseBatchStore } from "@/lib/queue/batches";
import { HELD_BY_META, isQuietHours } from "@/lib/queue/process";
import { env } from "@/lib/env";
import { whatsapp, WhatsAppApiError } from "@/lib/whatsapp";
import { sendNewArrivalTest, TestSendError } from "@/lib/whatsapp/test-send";
import type { Product, Variant } from "@/lib/types";
import { productInput } from "./schema";

/** warning = amber: it worked, but not fully (e.g. Meta held the message). */
export type SaveState = { error?: string; notice?: string; warning?: string } | null;

export async function saveProduct(_prev: SaveState, formData: FormData): Promise<SaveState> {
  const { supabase } = await requireStaff();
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

  // ── WhatsApp catalogue sync. Saving/publishing NEVER messages customers: only the owner's
  //    "Send to next 100 customers" button (after its confirm step) queues anyone.
  let notice = "Saved.";
  if (saved.active || before?.active) {
    const sync = await syncProductToCatalog(supabaseAdmin(), saved.id);
    notice += sync.ok ? " Synced to WhatsApp catalogue." : ` Catalogue sync failed: ${sync.error}`;
  }
  if (firstPublish) notice += " No customers were messaged. Use the WhatsApp box below to send it.";

  revalidatePath("/admin/products");
  revalidatePath(`/p/${saved.code}`);
  if (!input.id) redirect(`/admin/products/${saved.id}?saved=1`);
  return { notice };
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
    if (res.messageStatus === HELD_BY_META)
      return { warning: `Held by Meta, not delivered yet. Meta is checking this template's quality before delivering it to ${res.request.to}.` };
    return { notice: `Test sent to ${res.request.to}: Meta ${res.messageStatus ?? "accepted"} it (${res.messageId}).` };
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
 * Owner only: queue the next batch (<= 100) of opted-in customers who haven't had this product,
 * and send it now. Refused during quiet hours. Never starts another batch afterwards. `expected` is the
 * number the owner confirmed; if it no longer matches, nothing is queued.
 */
export async function sendNextBatch(productId: string, _prev: SaveState, formData: FormData): Promise<SaveState> {
  const { user } = await requireStaff({ role: "owner" });
  const expected = Number(formData.get("expected"));
  if (!Number.isInteger(expected) || expected <= 0) return { error: "Reload the page and try again." };
  // Marketing only goes out 09:00-21:00 UK. Refuse rather than queue for 9am: a batch only
  // ever starts from a click, and it should finish while you're watching.
  if (isQuietHours(new Date())) return { error: "It's quiet hours (9pm to 9am UK), so nothing was queued. Click again after 9am." };
  const store = new SupabaseBatchStore(supabaseAdmin());
  const cfg = batchConfig();
  try {
    const { jobIds } = await enqueueNextBatch(store, { productId, userId: user.id, expected, ...cfg });
    if (jobIds.length === 0) return { error: "That batch was already queued (double click?). Nothing more was sent." };
    const r = await runQueue(180_000, { jobIds });
    revalidatePath(`/admin/products/${productId}`);
    revalidatePath("/admin/broadcasts");
    const s = await productBatchStats(store, productId, cfg);
    const parts = [
      `${r.sent} sent`,
      r.held && `${r.held} held by Meta (not delivered yet)`,
      r.failed && `${r.failed} failed`,
      r.retried && `${r.retried} will retry`,
      r.skipped && `${r.skipped} skipped${cfg.testMode ? " (test mode, not messaged)" : ""}`,
    ].filter(Boolean).join(", ");
    const summary = `Batch of ${jobIds.length}: ${parts}.${s.waiting ? ` ${s.waiting} still waiting.` : ""} ${s.left} customers left.`;
    if (r.stopped) return { error: `STOPPED: ${r.stopped}. ${summary} The rest of the batch was not sent and counts as left. Fix this in Meta before sending more.` };
    if (r.held) return { warning: summary };
    return { notice: summary };
  } catch (err) {
    if (err instanceof BatchError) return { error: err.message };
    console.error("[sendNextBatch]", err);
    return { error: (err as Error).message };
  }
}
