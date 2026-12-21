"use server";
import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/auth";
import { parseCustomerCsv } from "@/lib/csv-import";
import { supabaseAdmin } from "@/lib/supabase/admin";

export type ImportState = { ok: boolean; message: string; details?: string[] } | null;

export async function importCustomers(_prev: ImportState, formData: FormData): Promise<ImportState> {
  await requireStaff();
  if (formData.get("confirm") !== "on") return { ok: false, message: "Please confirm these customers agreed to WhatsApp marketing." };
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { ok: false, message: "Choose a CSV file." };
  if (file.size > 5 * 1024 * 1024) return { ok: false, message: "File is over 5 MB. Split it up." };

  const parsed = parseCustomerCsv(await file.text());
  if (parsed.missingColumns.length) {
    return { ok: false, message: `Missing column(s): ${parsed.missingColumns.join(", ")}. Need at least phone and opted_in.` };
  }

  const db = supabaseAdmin();
  let added = 0, updated = 0, alreadyIn = 0, optedOut = 0;
  const now = new Date().toISOString();

  for (let i = 0; i < parsed.candidates.length; i += 500) {
    const chunk = parsed.candidates.slice(i, i + 500);
    const { data: existing, error } = await db.from("customers").select("id, phone_e164, name, opted_in, opted_out_at").in("phone_e164", chunk.map((c) => c.phone));
    if (error) return { ok: false, message: error.message };
    const byPhone = new Map((existing ?? []).map((e) => [e.phone_e164 as string, e]));

    const inserts = [];
    for (const c of chunk) {
      const ex = byPhone.get(c.phone);
      const consent = {
        opted_in: true,
        opted_in_at: c.optedInAt ?? now,
        opt_in_source: `csv_import${c.source ? ":" + c.source : ""}`,
        opt_in_wording: "Imported from CSV — consent recorded by shop staff",
      };
      if (!ex) {
        inserts.push({ phone_e164: c.phone, name: c.name, ...consent });
      } else if (ex.opted_out_at) {
        optedOut++; // a STOP always wins over an import
      } else if (ex.opted_in) {
        alreadyIn++;
      } else {
        const { error: uErr } = await db.from("customers").update({ ...consent, ...(ex.name ? {} : { name: c.name }) }).eq("id", ex.id);
        if (uErr) return { ok: false, message: uErr.message };
        updated++;
      }
    }
    if (inserts.length) {
      const { error: iErr } = await db.from("customers").insert(inserts);
      if (iErr) return { ok: false, message: iErr.message };
      added += inserts.length;
    }
  }

  revalidatePath("/admin/customers");
  return {
    ok: true,
    message: `Imported ${added} new, opted in ${updated} existing.`,
    details: [
      alreadyIn && `${alreadyIn} were already opted in`,
      optedOut && `${optedOut} skipped — they previously replied STOP`,
      parsed.skippedNoConsent && `${parsed.skippedNoConsent} skipped — not marked as opted in`,
      parsed.skippedBadPhone && `${parsed.skippedBadPhone} skipped — invalid phone number`,
      parsed.duplicatesInFile && `${parsed.duplicatesInFile} duplicate rows ignored`,
    ].filter(Boolean) as string[],
  };
}

/**
 * Unsubscribe (any staff) or re-subscribe (owner only, when the customer asked) a customer.
 * Unsubscribing mirrors a WhatsApp STOP: opted out, and anything still queued is skipped.
 */
export async function setSubscribed(customerId: string, subscribe: boolean) {
  const { staff } = await requireStaff();
  const db = supabaseAdmin();
  if (subscribe) {
    if (staff.role !== "owner") return;
    await db
      .from("customers")
      .update({ opted_in: true, opted_out_at: null, opted_in_at: new Date().toISOString(), opt_in_source: "re-subscribed by owner", opt_in_wording: "Owner re-subscribed the customer at their request" })
      .eq("id", customerId);
  } else {
    await db.from("customers").update({ opted_in: false, opted_out_at: new Date().toISOString() }).eq("id", customerId);
    await db.from("message_queue").update({ status: "skipped", last_error: "opted_out" }).eq("customer_id", customerId).eq("status", "queued");
  }
  revalidatePath("/admin/customers");
}
