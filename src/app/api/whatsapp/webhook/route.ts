import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { whatsapp } from "@/lib/whatsapp";
import { verifyMetaSignature } from "@/lib/whatsapp/signature";
import { handleWhatsAppPayload, whatsappPayloadSchema } from "@/lib/webhooks/whatsapp-handler";
import { whatsappDeps } from "@/lib/webhooks/deps";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Meta's one-time subscription check. */
export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  const token = env().WA_VERIFY_TOKEN;
  if (p.get("hub.mode") === "subscribe" && token && p.get("hub.verify_token") === token) {
    return new NextResponse(p.get("hub.challenge") ?? "", { status: 200, headers: { "Content-Type": "text/plain" } });
  }
  return new NextResponse("forbidden", { status: 403 });
}

export async function POST(req: NextRequest) {
  const raw = await req.text();
  if (!verifyMetaSignature(raw, req.headers.get("x-hub-signature-256"), env().WA_APP_SECRET)) {
    return NextResponse.json({ error: "invalid signature" }, { status: 401 });
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "bad json" }, { status: 400 });
  }
  const parsed = whatsappPayloadSchema.safeParse(json);
  if (!parsed.success) return NextResponse.json({ ignored: true }); // 200 so Meta doesn't retry junk

  try {
    const result = await handleWhatsAppPayload(parsed.data, whatsappDeps(supabaseAdmin(), whatsapp()));
    return NextResponse.json(result);
  } catch (err) {
    console.error("[whatsapp] handler failed", err);
    return NextResponse.json({ error: "handler failed" }, { status: 500 }); // Meta retries
  }
}
