"use server";
import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/admin";

/** Switched off: a combined send queued every customer at once. Products now go out in batches of 100. */
export async function sendBroadcast(_id: string): Promise<{ ok: boolean; message: string }> {
  await requireStaff();
  return { ok: false, message: "Combined sends are switched off. Send each product from its page, 100 customers at a time." };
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
