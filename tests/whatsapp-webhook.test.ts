import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { verifyMetaSignature } from "@/lib/whatsapp/signature";
import {
  detectKeyword,
  handleWhatsAppPayload,
  overwritableBy,
  whatsappPayloadSchema,
  type CustomerConsent,
  type WhatsAppWebhookDeps,
} from "@/lib/webhooks/whatsapp-handler";

const SECRET = "app-secret";
const sign = (body: string) => "sha256=" + createHmac("sha256", SECRET).update(body).digest("hex");

function payload(value: Record<string, unknown>, field = "messages") {
  return whatsappPayloadSchema.parse({
    object: "whatsapp_business_account",
    entry: [{ id: "WABA", changes: [{ field, value: { messaging_product: "whatsapp", metadata: {}, ...value } }] }],
  });
}

const textMsg = (body: string, id = "wamid.in1", from = "447700900123") => ({
  contacts: [{ wa_id: from, profile: { name: "Aisha" } }],
  messages: [{ from, id, timestamp: "1", type: "text", text: { body } }],
});

function fakeDeps(start: Partial<CustomerConsent> = {}) {
  const state = {
    customer: { id: "c1", opted_in: true, opted_out_at: null, ...start } as CustomerConsent,
    seen: new Set<string>(),
    inbound: [] as Array<{ body: string | null; type: string }>,
    statuses: [] as Array<[string, string, string | null]>,
    replies: [] as string[],
  };
  const deps: WhatsAppWebhookDeps = {
    claimMessage: vi.fn(async (id) => (state.seen.has(id) ? false : (state.seen.add(id), true))),
    releaseMessage: vi.fn(async (id) => void state.seen.delete(id)),
    findOrCreateCustomer: vi.fn(async () => ({ ...state.customer })),
    optOut: vi.fn(async () => { state.customer = { ...state.customer, opted_in: false, opted_out_at: "now" }; }),
    optIn: vi.fn(async () => { state.customer = { ...state.customer, opted_in: true, opted_out_at: null }; }),
    storeInbound: vi.fn(async (m) => void state.inbound.push({ body: m.body, type: m.type })),
    applyStatus: vi.fn(async (id, s, e) => void state.statuses.push([id, s, e])),
    confirm: vi.fn(async (_p, t) => void state.replies.push(t)),
  };
  return { deps, state };
}

describe("signature", () => {
  it("accepts a valid X-Hub-Signature-256 and rejects tampering", () => {
    const body = JSON.stringify({ hello: "world" });
    expect(verifyMetaSignature(body, sign(body), SECRET)).toBe(true);
    expect(verifyMetaSignature(body + " ", sign(body), SECRET)).toBe(false);
    expect(verifyMetaSignature(body, sign(body), "other")).toBe(false);
    expect(verifyMetaSignature(body, null, SECRET)).toBe(false);
    expect(verifyMetaSignature(body, "sha256=abc", SECRET)).toBe(false);
    expect(verifyMetaSignature(body, sign(body), "")).toBe(false);
  });
});

describe("keywords", () => {
  it.each([
    ["STOP", "stop"], ["stop", "stop"], [" Stop. ", "stop"], ["Unsubscribe", "stop"], ["STOP ALL", "stop"],
    ["START", "start"], ["start!", "start"], ["Yes", "yes"],
    ["stop sending me the red one", null], ["Is this in stock?", null], ["", null],
  ])("%j -> %s", (text, expected) => expect(detectKeyword(text)).toBe(expected));
});

describe("handleWhatsAppPayload", () => {
  it("STOP opts the customer out and confirms once", async () => {
    const { deps, state } = fakeDeps();
    const res = await handleWhatsAppPayload(payload(textMsg("STOP")), deps);
    expect(res.optOuts).toBe(1);
    expect(state.customer.opted_out_at).not.toBeNull();
    expect(state.replies).toHaveLength(1);
    expect(deps.findOrCreateCustomer).toHaveBeenCalledWith("+447700900123", "Aisha");
  });

  it("a repeated STOP from an already opted-out customer doesn't re-confirm", async () => {
    const { deps, state } = fakeDeps({ opted_in: false, opted_out_at: "2026-12-01" });
    await handleWhatsAppPayload(payload(textMsg("stop")), deps);
    expect(deps.optOut).not.toHaveBeenCalled();
    expect(state.replies).toHaveLength(0);
  });

  it("START opts back in", async () => {
    const { deps, state } = fakeDeps({ opted_in: false, opted_out_at: "2026-12-01" });
    const res = await handleWhatsAppPayload(payload(textMsg("START")), deps);
    expect(res.optIns).toBe(1);
    expect(state.customer).toMatchObject({ opted_in: true, opted_out_at: null });
    expect(deps.optIn).toHaveBeenCalledWith("c1", "whatsapp_reply:start");
  });

  it("YES re-subscribes someone who sent STOP…", async () => {
    const { deps } = fakeDeps({ opted_in: false, opted_out_at: "2026-12-01" });
    await handleWhatsAppPayload(payload(textMsg("Yes")), deps);
    expect(deps.optIn).toHaveBeenCalled();
  });

  it("…but a casual YES in normal chat is NOT marketing consent", async () => {
    const { deps, state } = fakeDeps({ opted_in: false, opted_out_at: null });
    await handleWhatsAppPayload(payload(textMsg("yes")), deps);
    expect(deps.optIn).not.toHaveBeenCalled();
    expect(state.customer.opted_in).toBe(false);
  });

  it("ordinary chat is stored for the inbox and never auto-replied", async () => {
    const { deps, state } = fakeDeps();
    await handleWhatsAppPayload(payload(textMsg("Do you have SM-101 in L?")), deps);
    expect(state.inbound).toEqual([{ body: "Do you have SM-101 in L?", type: "text" }]);
    expect(state.replies).toHaveLength(0);
  });

  it("records the Reserve quick-reply payload", async () => {
    const { deps, state } = fakeDeps();
    await handleWhatsAppPayload(
      payload({ messages: [{ from: "447700900123", id: "wamid.btn", type: "button", button: { payload: "RESERVE:SM-101", text: "Reserve" } }] }),
      deps,
    );
    expect(state.inbound[0]).toEqual({ body: "RESERVE:SM-101", type: "button" });
  });

  it("dedupes redelivered messages", async () => {
    const { deps } = fakeDeps();
    await handleWhatsAppPayload(payload(textMsg("STOP")), deps);
    const res = await handleWhatsAppPayload(payload(textMsg("STOP")), deps);
    expect(res.duplicates).toBe(1);
    expect(deps.optOut).toHaveBeenCalledTimes(1);
  });

  it("stores delivery statuses with error details", async () => {
    const { deps, state } = fakeDeps();
    await handleWhatsAppPayload(
      payload({
        statuses: [
          { id: "wamid.out1", status: "delivered", timestamp: "1", recipient_id: "447700900123" },
          { id: "wamid.out2", status: "failed", timestamp: "1", recipient_id: "447700900123", errors: [{ code: 131049, title: "Not delivered to maintain healthy ecosystem engagement" }] },
        ],
      }),
      deps,
    );
    expect(state.statuses).toEqual([
      ["wamid.out1", "delivered", null],
      ["wamid.out2", "failed", "[131049] Not delivered to maintain healthy ecosystem engagement"],
    ]);
  });

  it("ignores coexistence echo/history fields", async () => {
    const { deps } = fakeDeps();
    const res = await handleWhatsAppPayload(payload(textMsg("STOP"), "smb_message_echoes"), deps);
    expect(res).toMatchObject({ messages: 0, optOuts: 0 });
  });

  it("releases the message id if handling fails", async () => {
    const { deps, state } = fakeDeps();
    deps.optOut = vi.fn(async () => { throw new Error("db down"); });
    await expect(handleWhatsAppPayload(payload(textMsg("STOP")), deps)).rejects.toThrow();
    expect(state.seen.size).toBe(0);
  });
});

describe("status ordering", () => {
  it("never moves backwards", () => {
    expect(overwritableBy("delivered")).toEqual(["held_for_quality_assessment", "accepted", "sent"]);
    expect(overwritableBy("read")).toEqual(["held_for_quality_assessment", "accepted", "sent", "delivered"]);
    expect(overwritableBy("sent")).toEqual(["held_for_quality_assessment", "accepted"]);
    expect(overwritableBy("failed")).toContain("held_for_quality_assessment");
    expect(overwritableBy("failed")).not.toContain("read");
    expect(overwritableBy("bogus")).toEqual([]);
  });
});
