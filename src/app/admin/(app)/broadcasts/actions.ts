"use server";
import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { enqueueBroadcast } from "@/lib/queue/enqueue";
import { kickQueue } from "@/lib/queue/run";
import type { Broadcast } from "@/lib/types";

export async function sendBroadcast(id: string): Promise<{ ok: boolean; message: string }> {
  await requireStaff();
  const db = supabaseAdmin();
  // Claim the draft so a double tap can't send twice.
  const { data: claimed } = await db.from("broadcasts").update({ status: "queued" }).eq("id", id).eq("status", "draft").select().maybeSingle<Broadcast>();
  if (!claimed) return { ok: false, message: "This send has already gone (or was cancelled)." };
  try {
    const n = await enqueueBroadcast(db, id);
    kickQueue();
    revalidatePath("/admin/broadcasts");
    return { ok: true, message: `Queued for ${n} customers. Messages go out over the next few minutes (marketing pauses 9pm–9am).` };
  } catch (e) {
    await db.from("broadcasts").update({ status: "draft" }).eq("id", id);
    return { ok: false, message: (e as Error).message };
  }
}

export async function cancelBroadcast(id: string) {
  await requireStaff();
  const db = supabaseAdmin();
  await db.from("broadcasts").update({ status: "cancelled" }).eq("id", id).in("status", ["draft", "queued"]);
  await db.from("message_queue").update({ status: "skipped", last_error: "broadcast_cancelled" }).eq("broadcast_id", id).eq("status", "queued");
  revalidatePath("/admin/broadcasts");
}

export async function removeFromBroadcast(id: string, productId: string) {
  await requireStaff();
  const db = supabaseAdmin();
  const { data } = await db.from("broadcasts").select("product_ids").eq("id", id).eq("status", "draft").maybeSingle();
  if (!data) return;
  await db.from("broadcasts").update({ product_ids: (data.product_ids as string[]).filter((p) => p !== productId) }).eq("id", id);
  revalidatePath("/admin/broadcasts");
}
