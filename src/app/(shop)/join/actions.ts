"use server";
import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { toE164 } from "@/lib/phone";
import { cleanRef } from "@/lib/links";
import { CONSENT_TEXT, CONSENT_VERSION } from "@/lib/consent";

export type JoinState = { ok: true; name: string } | { ok: false; error: string } | null;

const schema = z.object({
  name: z.string().trim().min(1, "Please enter your name").max(80),
  phone: z.string().trim().min(6, "Please enter your WhatsApp number"),
  consent: z.literal("on", { message: "Please tick the box to agree to WhatsApp messages" }),
  ref: z.string().optional(),
  website: z.string().max(0).optional(), // honeypot: real people leave it empty
});

export async function joinList(_prev: JoinState, formData: FormData): Promise<JoinState> {
  const parsed = schema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    if (parsed.error.issues.some((i) => i.path[0] === "website")) return { ok: true, name: "" };
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Please check the form" };
  }
  const phone = toE164(parsed.data.phone);
  if (!phone) return { ok: false, error: "That doesn't look like a valid mobile number. Try 07… or +44…" };

  const db = supabaseAdmin();
  const source = `join_page${cleanRef(parsed.data.ref) ? ":" + cleanRef(parsed.data.ref) : ""}`;
  const { error } = await db.from("customers").upsert(
    {
      phone_e164: phone,
      name: parsed.data.name,
      opted_in: true,
      opted_in_at: new Date().toISOString(),
      opt_in_source: source,
      opt_in_wording: `[${CONSENT_VERSION}] ${CONSENT_TEXT}`,
      opted_out_at: null, // explicit fresh consent overrides an earlier STOP
    },
    { onConflict: "phone_e164" },
  );
  if (error) {
    console.error("[join]", error);
    return { ok: false, error: "Sorry, something went wrong. Please try again." };
  }
  return { ok: true, name: parsed.data.name.split(" ")[0] ?? "" };
}
