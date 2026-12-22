import { describe, expect, it } from "vitest";
import { backoffMs, blockReason, isQuietHours, processQueue, TEST_MODE_SKIP, type QueueRepo } from "@/lib/queue/process";
import { MockWhatsAppClient, WhatsAppApiError, type SendTemplateInput, type WhatsAppClient } from "@/lib/whatsapp/client";
import type { Customer, MessageJob } from "@/lib/types";
import { customer, job } from "./helpers";

class MemoryRepo implements QueueRepo {
  sent: Array<{ id: string; wa: string }> = [];
  failed: Array<{ id: string; error: string; retryAt: Date | null }> = [];
  skipped: Array<{ id: string; reason: string }> = [];
  claims: Array<{ limit: number; includeMarketing: boolean }> = [];
  constructor(public queue: MessageJob[], public customers: Customer[]) {}
  async claim(limit: number, includeMarketing: boolean) {
    this.claims.push({ limit, includeMarketing });
    const eligible = this.queue.filter((j) => includeMarketing || j.kind === "utility");
    const out = eligible.slice(0, limit);
    this.queue = this.queue.filter((j) => !out.includes(j));
    return out;
  }
  async getCustomer(id: string) {
    return this.customers.find((c) => c.id === id) ?? null;
  }
  async markSent(j: MessageJob, wa: string) {
    this.sent.push({ id: j.id, wa });
  }
  async markFailed(j: MessageJob, error: string, retryAt: Date | null) {
    this.failed.push({ id: j.id, error, retryAt });
  }
  async markSkipped(j: MessageJob, reason: string) {
    this.skipped.push({ id: j.id, reason });
  }
  sentLast24h = 0;
  async recipientsSentSince() {
    return this.sentLast24h;
  }
}

const NOON = new Date("2026-12-14T12:00:00Z"); // 12:00 in London (GMT)
const base = { language: "en_GB", batchSize: 100, ratePerSecond: 1000, now: () => NOON, sleep: async () => {}, random: () => 0.5 };

const newArrival = (over: Partial<MessageJob> = {}) =>
  job({
    template: "new_arrival",
    kind: "marketing",
    params: { name: "Aisha", product: "Emerald Anarkali (SM-101)", price: "£65", header_image: "https://x.test/a.jpg", url_suffix: "p/SM-101?ref=wa", reserve_payload: "RESERVE:SM-101" },
    ...over,
  });

describe("processQueue", () => {
  it("TEST MODE: only allowed numbers are messaged; everyone else is skipped, never sent", async () => {
    const real = customer({ id: "c2", phone_e164: "+447700900999" });
    const repo = new MemoryRepo(
      [newArrival({ id: "j1", customer_id: "c1" }), newArrival({ id: "j2", customer_id: "c2" }), job({ id: "j3", customer_id: "c2" })],
      [customer(), real],
    );
    const client = new MockWhatsAppClient(false);
    const res = await processQueue({ ...base, repo, client, allowedRecipients: new Set(["+447700900123"]) });
    expect(client.sent.map((s) => (s.payload as SendTemplateInput).to)).toEqual(["+447700900123"]);
    expect(repo.skipped).toEqual([{ id: "j2", reason: TEST_MODE_SKIP }, { id: "j3", reason: TEST_MODE_SKIP }]);
    expect(res).toMatchObject({ sent: 1, skipped: 2 });
  });

  it("daily limit: stops claiming marketing at the Meta tier cap, utility still goes", async () => {
    const people = Array.from({ length: 5 }, (_, i) => customer({ id: `c${i}`, phone_e164: `+44770090010${i}` }));
    const repo = new MemoryRepo([...people.map((p, i) => newArrival({ id: `m${i}`, customer_id: p.id })), job({ id: "u1", customer_id: "c0" })], people);
    repo.sentLast24h = 247; // 3 left of 250
    const client = new MockWhatsAppClient(false);
    const res = await processQueue({ ...base, repo, client, dailyLimit: 250 });
    const sent = client.sent.map((s) => (s.payload as SendTemplateInput).template);
    expect(sent.filter((t) => t === "new_arrival")).toHaveLength(3);
    expect(sent).toContain("order_ready_v2");
    expect(res.sent).toBe(4);
    expect(repo.queue.map((j) => j.id)).toEqual(["m3", "m4"]); // left for tomorrow
  });

  it("daily limit reached: no marketing claimed at all", async () => {
    const repo = new MemoryRepo([newArrival()], [customer()]);
    repo.sentLast24h = 250;
    await processQueue({ ...base, repo, client: new MockWhatsAppClient(false), dailyLimit: 250 });
    expect(repo.claims[0]?.includeMarketing).toBe(false);
    expect(repo.queue).toHaveLength(1);
  });

  it("owner send-now (ignoreQuietHours) sends marketing at 22:30; the normal worker holds it", async () => {
    const LATE = () => new Date("2026-12-14T22:30:00Z"); // 22:30 London
    const held = new MemoryRepo([newArrival()], [customer({ opted_in: true })]);
    await processQueue({ ...base, now: LATE, repo: held, client: new MockWhatsAppClient(false) });
    expect(held.claims[0]?.includeMarketing).toBe(false);
    expect(held.sent).toHaveLength(0);

    const now = new MemoryRepo([newArrival()], [customer({ opted_in: true })]);
    const res = await processQueue({ ...base, now: LATE, repo: now, client: new MockWhatsAppClient(false), ignoreQuietHours: true });
    expect(now.claims[0]?.includeMarketing).toBe(true);
    expect(res.sent).toBe(1);
  });

  it("sends new_arrival under the Meta template name from config, with our components", async () => {
    const repo = new MemoryRepo([newArrival(), job()], [customer({ opted_in: true })]);
    const client = new MockWhatsAppClient(false);
    await processQueue({ ...base, repo, client, templateNames: { new_arrival: "new_arrival_v9" } });
    const [na, util] = client.sent.map((s) => s.payload as SendTemplateInput);
    expect(na?.template).toBe("new_arrival_v9");
    expect(na?.language).toBe("en_GB");
    expect(na?.components.map((c) => c.type)).toEqual(["header", "body", "button", "button"]);
    expect(na?.components[1]).toEqual({ type: "body", parameters: [
      { type: "text", parameter_name: "name", text: "Aisha" },
      { type: "text", parameter_name: "product", text: "Emerald Anarkali (SM-101)" },
      { type: "text", parameter_name: "price", text: "£65" },
    ] });
    expect(util?.template).toBe("order_ready_v2"); // unmapped templates keep their own name
  });

  it("sends a utility template with the right components", async () => {
    const repo = new MemoryRepo([job()], [customer()]);
    const client = new MockWhatsAppClient(false);
    const res = await processQueue({ ...base, repo, client });
    expect(res).toEqual({ sent: 1, failed: 0, retried: 0, skipped: 0, held: 0 });
    expect(repo.sent[0]?.wa).toMatch(/^wamid\./);
    const payload = client.sent[0]!.payload as SendTemplateInput;
    expect(payload.to).toBe("+447700900123");
    expect(payload.template).toBe("order_ready_v2");
    expect(payload.components).toEqual([
      { type: "body", parameters: [
        { type: "text", parameter_name: "name", text: "Aisha" },
        { type: "text", parameter_name: "order_code", text: "SM-1042" },
      ] },
    ]);
  });

  it("builds header image, URL button and quick reply for new_arrival", async () => {
    const repo = new MemoryRepo([newArrival()], [customer()]);
    const client = new MockWhatsAppClient(false);
    await processQueue({ ...base, repo, client });
    const comps = (client.sent[0]!.payload as SendTemplateInput).components;
    expect(comps[0]).toEqual({ type: "header", parameters: [{ type: "image", image: { link: "https://x.test/a.jpg" } }] });
    expect(comps[2]).toMatchObject({ type: "button", sub_type: "url", index: "0", parameters: [{ text: "p/SM-101?ref=wa" }] });
    expect(comps[3]).toMatchObject({ type: "button", sub_type: "quick_reply", index: "1", parameters: [{ payload: "RESERVE:SM-101" }] });
  });

  it("never messages opted-out customers, even utility", async () => {
    const repo = new MemoryRepo([job(), newArrival({ id: "j2" })], [customer({ opted_in: false, opted_out_at: "2026-12-10T00:00:00Z" })]);
    const client = new MockWhatsAppClient(false);
    const res = await processQueue({ ...base, repo, client });
    expect(client.sent).toHaveLength(0);
    expect(res.skipped).toBe(2);
    expect(repo.skipped.map((s) => s.reason)).toEqual(["opted_out", "opted_out"]);
  });

  it("skips marketing for customers who only ordered (not opted in) but still sends utility", async () => {
    const repo = new MemoryRepo([newArrival(), job({ id: "j2" })], [customer({ opted_in: false })]);
    const client = new MockWhatsAppClient(false);
    const res = await processQueue({ ...base, repo, client });
    expect(res).toMatchObject({ sent: 1, skipped: 1 });
    expect(repo.skipped[0]).toEqual({ id: "j1", reason: "not_opted_in" });
  });

  it("retries retryable errors with backoff, gives up on permanent ones", async () => {
    const client: WhatsAppClient = {
      ...new MockWhatsAppClient(false),
      sendText: async () => ({ messageId: "x" }),
      upsertCatalogItem: async (i) => ({ retailerId: i.retailerId }),
      setCatalogItemAvailability: async () => {},
      sendTemplate: async (input) => {
        if (input.to === "+447700900001") throw new WhatsAppApiError("[130429] Rate limit hit", 400, 130429, true);
        throw new WhatsAppApiError("[131026] Message undeliverable", 400, 131026, false);
      },
    };
    const repo = new MemoryRepo(
      [job({ id: "rate", customer_id: "a" }), job({ id: "dead", customer_id: "b" })],
      [customer({ id: "a", phone_e164: "+447700900001" }), customer({ id: "b", phone_e164: "+447700900002" })],
    );
    const res = await processQueue({ ...base, repo, client });
    expect(res).toMatchObject({ retried: 1, failed: 1 });
    const rate = repo.failed.find((f) => f.id === "rate")!;
    expect(rate.retryAt!.getTime() - NOON.getTime()).toBe(30_000); // attempt 1, jitter 0.5 -> exactly base
    expect(repo.failed.find((f) => f.id === "dead")!.retryAt).toBeNull();
  });

  it("stops retrying after max_attempts", async () => {
    const client = new MockWhatsAppClient(false);
    client.sendTemplate = async () => { throw new WhatsAppApiError("[131000] boom", 500, 131000, true); };
    const repo = new MemoryRepo([job({ attempts: 5, max_attempts: 5 })], [customer()]);
    const res = await processQueue({ ...base, repo, client });
    expect(res.failed).toBe(1);
    expect(repo.failed[0]!.retryAt).toBeNull();
  });

  it("fails permanently on bad params without calling WhatsApp", async () => {
    const client = new MockWhatsAppClient(false);
    const repo = new MemoryRepo([job({ params: { name: "" } })], [customer()]);
    const res = await processQueue({ ...base, repo, client });
    expect(res.failed).toBe(1);
    expect(client.sent).toHaveLength(0);
    expect(repo.failed[0]!.error).toMatch(/bad_params/);
  });

  it("rate-limits between sends and respects batch size", async () => {
    const jobs = Array.from({ length: 60 }, (_, i) => job({ id: `j${i}`, idempotency_key: `k${i}` }));
    const repo = new MemoryRepo(jobs, [customer()]);
    const sleeps: number[] = [];
    const res = await processQueue({ ...base, repo, client: new MockWhatsAppClient(false), batchSize: 40, ratePerSecond: 20, sleep: async (ms) => { sleeps.push(ms); } });
    expect(res.sent).toBe(40);
    expect(sleeps).toHaveLength(40);
    expect(sleeps.every((ms) => ms === 50)).toBe(true);
    expect(repo.claims.map((c) => c.limit)).toEqual([25, 15]);
    expect(repo.queue).toHaveLength(20);
  });

  it("holds marketing during quiet hours but still sends utility", async () => {
    const night = new Date("2026-12-14T22:30:00Z");
    const repo = new MemoryRepo([newArrival(), job({ id: "j2" })], [customer()]);
    const res = await processQueue({ ...base, now: () => night, repo, client: new MockWhatsAppClient(false) });
    expect(res.sent).toBe(1);
    expect(repo.claims[0]!.includeMarketing).toBe(false);
    expect(repo.queue.map((j) => j.template)).toEqual(["new_arrival"]);
  });

  it("stops claiming when the time budget is used up", async () => {
    let t = NOON.getTime();
    const repo = new MemoryRepo(Array.from({ length: 100 }, (_, i) => job({ id: `j${i}` })), [customer()]);
    const res = await processQueue({ ...base, repo, client: new MockWhatsAppClient(false), now: () => new Date(t), sleep: async () => { t += 1000; }, timeBudgetMs: 10_000 });
    expect(res.sent).toBe(25); // first chunk finishes, no second claim
    expect(repo.claims).toHaveLength(1);
  });
});

describe("helpers", () => {
  it("backoff grows and caps at ~1h", () => {
    const fixed = () => 0.5;
    expect([1, 2, 3, 4].map((a) => backoffMs(a, fixed))).toEqual([30_000, 60_000, 120_000, 240_000]);
    expect(backoffMs(20, fixed)).toBe(3_600_000);
  });

  it("quiet hours follow UK time incl. BST", () => {
    expect(isQuietHours(new Date("2026-07-01T07:30:00Z"))).toBe(true); // 08:30 BST
    expect(isQuietHours(new Date("2026-07-01T08:30:00Z"))).toBe(false); // 09:30 BST
    expect(isQuietHours(new Date("2026-12-14T08:30:00Z"))).toBe(true); // 08:30 GMT
    expect(isQuietHours(new Date("2026-12-14T20:59:00Z"))).toBe(false); // 20:59 GMT
    expect(isQuietHours(new Date("2026-07-01T20:00:00Z"))).toBe(true); // 21:00 BST
  });

  it("blockReason", () => {
    expect(blockReason(null, "utility")).toBe("customer_not_found");
    expect(blockReason(customer(), "marketing")).toBeNull();
    expect(blockReason(customer({ opted_in: false }), "utility")).toBeNull();
  });
});
