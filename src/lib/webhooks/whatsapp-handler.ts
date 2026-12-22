import { z } from "zod";
import { toE164 } from "../phone";

// ── Payload (only the parts we use; everything else passes through) ──────────
const statusSchema = z.object({
  id: z.string(),
  status: z.string(),
  recipient_id: z.string().optional(),
  errors: z.array(z.object({ code: z.number().optional(), title: z.string().optional(), message: z.string().optional() }).loose()).optional(),
}).loose();

const messageSchema = z.object({
  from: z.string(),
  id: z.string(),
  type: z.string(),
  text: z.object({ body: z.string() }).optional(),
  button: z.object({ payload: z.string().optional(), text: z.string().optional() }).optional(),
  interactive: z.object({ button_reply: z.object({ id: z.string(), title: z.string() }).optional() }).loose().optional(),
}).loose();

const valueSchema = z.object({
  contacts: z.array(z.object({ wa_id: z.string(), profile: z.object({ name: z.string() }).optional() }).loose()).optional(),
  messages: z.array(messageSchema).optional(),
  statuses: z.array(statusSchema).optional(),
}).loose();

export const whatsappPayloadSchema = z.object({
  object: z.string(),
  entry: z.array(z.object({ changes: z.array(z.object({ field: z.string(), value: z.unknown() }).loose()) }).loose()),
}).loose();

export type WhatsAppPayload = z.infer<typeof whatsappPayloadSchema>;

// ── Keywords ─────────────────────────────────────────────────────────────────
const normalise = (s: string) => s.toUpperCase().replace(/[^A-Z ]/g, " ").replace(/\s+/g, " ").trim();
const STOP_WORDS = new Set(["STOP", "STOP ALL", "STOPALL", "UNSUBSCRIBE", "OPT OUT", "OPTOUT", "STOP MESSAGES", "STOP PROMOTIONS"]);
const START_WORDS = new Set(["START", "SUBSCRIBE", "UNSTOP", "OPT IN", "OPTIN"]);

export type Keyword = "stop" | "start" | "yes" | null;
export function detectKeyword(text: string | undefined | null): Keyword {
  if (!text) return null;
  const t = normalise(text);
  if (STOP_WORDS.has(t)) return "stop";
  if (START_WORDS.has(t)) return "start";
  if (t === "YES") return "yes";
  return null;
}

// ── Delivery status ordering (webhooks can arrive out of order) ─────────────
// held_for_quality_assessment = Meta is holding the message (send-time status), so any later status replaces it.
const RANK: Record<string, number> = { held_for_quality_assessment: 0, accepted: 0, sent: 1, delivered: 2, read: 3, failed: 4 };
/** Statuses an incoming status may overwrite. "failed" can replace anything but "read". */
export function overwritableBy(next: string): string[] {
  const r = RANK[next];
  if (r === undefined) return [];
  if (next === "failed") return ["held_for_quality_assessment", "accepted", "sent", "delivered"];
  return Object.keys(RANK).filter((s) => RANK[s]! < r && s !== "failed");
}

// ── Handler ──────────────────────────────────────────────────────────────────
export interface CustomerConsent {
  id: string;
  opted_in: boolean;
  opted_out_at: string | null;
}

export interface WhatsAppWebhookDeps {
  claimMessage(waMessageId: string): Promise<boolean>;
  releaseMessage(waMessageId: string): Promise<void>;
  findOrCreateCustomer(phoneE164: string, profileName: string | null): Promise<CustomerConsent>;
  optOut(customerId: string): Promise<void>;
  optIn(customerId: string, source: string): Promise<void>;
  storeInbound(msg: { customerId: string; waMessageId: string; type: string; body: string | null }): Promise<void>;
  applyStatus(waMessageId: string, status: string, error: string | null): Promise<void>;
  /** Free-form confirmation; we're inside the 24h window because they just messaged us. */
  confirm(phoneE164: string, text: string): Promise<void>;
}

export interface WhatsAppHandleResult {
  statuses: number;
  messages: number;
  optOuts: number;
  optIns: number;
  duplicates: number;
}

export const STOP_REPLY = "You've been unsubscribed from Style Mantra new arrivals and won't get any more messages from us. Reply START to rejoin.";
export const START_REPLY = "Welcome back! You'll get Style Mantra new arrivals on WhatsApp again. Reply STOP any time to unsubscribe.";

export async function handleWhatsAppPayload(payload: WhatsAppPayload, deps: WhatsAppWebhookDeps): Promise<WhatsAppHandleResult> {
  const res: WhatsAppHandleResult = { statuses: 0, messages: 0, optOuts: 0, optIns: 0, duplicates: 0 };
  if (payload.object !== "whatsapp_business_account") return res;

  for (const entry of payload.entry) {
    for (const change of entry.changes) {
      // Coexistence also sends smb_message_echoes / history / smb_app_state_sync: staff's own chats, ignored.
      if (change.field !== "messages") continue;
      const value = valueSchema.safeParse(change.value);
      if (!value.success) continue;

      for (const s of value.data.statuses ?? []) {
        const err = s.errors?.map((e) => `[${e.code ?? "?"}] ${e.title ?? ""} ${e.message ?? ""}`.trim()).join("; ") || null;
        await deps.applyStatus(s.id, s.status, err);
        res.statuses++;
      }

      for (const m of value.data.messages ?? []) {
        if (!(await deps.claimMessage(m.id))) {
          res.duplicates++;
          continue;
        }
        try {
          const phone = toE164(m.from);
          if (!phone) continue;
          const name = value.data.contacts?.find((c) => c.wa_id === m.from)?.profile?.name ?? null;
          const customer = await deps.findOrCreateCustomer(phone, name);
          const body = m.text?.body ?? m.button?.payload ?? m.button?.text ?? m.interactive?.button_reply?.title ?? null;
          await deps.storeInbound({ customerId: customer.id, waMessageId: m.id, type: m.type, body });
          res.messages++;

          const kw = detectKeyword(m.text?.body ?? m.button?.text);
          if (kw === "stop") {
            if (!customer.opted_out_at) {
              await deps.optOut(customer.id);
              await deps.confirm(phone, STOP_REPLY).catch(() => undefined);
            }
            res.optOuts++;
          } else if (kw === "start" || (kw === "yes" && customer.opted_out_at)) {
            // A bare "YES" only re-subscribes someone who previously sent STOP: customers often say
            // "yes" to staff in normal chat, and that must not count as marketing consent.
            if (!customer.opted_in || customer.opted_out_at) {
              await deps.optIn(customer.id, `whatsapp_reply:${kw}`);
              await deps.confirm(phone, START_REPLY).catch(() => undefined);
            }
            res.optIns++;
          }
          // Anything else: a human answers it in the WhatsApp Business app. No bot.
        } catch (e) {
          await deps.releaseMessage(m.id);
          throw e;
        }
      }
    }
  }
  return res;
}
