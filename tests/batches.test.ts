/**
 * Batch sending, simulated end to end with FAKE sends only: 463 made-up customers, an in-memory
 * database and the mock WhatsApp client. Nothing here talks to Meta or Supabase.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { BatchError, enqueueNextBatch, productBatchStats, type BatchStore, type ProductJob } from "@/lib/queue/batches";
import { HELD_BY_META, processQueue, STOPPED_PREFIX, stopReasonFor, TEST_MODE_SKIP, type QueueRepo } from "@/lib/queue/process";
import { MockWhatsAppClient, WhatsAppApiError, type SendTemplateInput } from "@/lib/whatsapp/client";
import type { Customer, MessageJob } from "@/lib/types";
import { customer, job } from "./helpers";

const PRODUCT = "p-sm125";
type Row = MessageJob & ProductJob;

/** One fake database serving both the batch code and the queue processor. */
class World implements BatchStore, QueueRepo {
  jobs: Row[] = [];
  logs = new Map<string, string>();
  scope: Set<string> | null = null; // like SupabaseJobIdsRepo: only this batch's jobs
  clock = new Date("2026-12-22T12:00:00Z");
  private n = 0;
  constructor(public customers: Customer[]) {}

  // BatchStore
  async productJobs() {
    return this.jobs.filter((j) => j.template === "new_arrival").map((j) => ({ ...j }));
  }
  async optedInCustomers() {
    return this.customers.filter((c) => c.opted_in && !c.opted_out_at).map((c) => ({ id: c.id, name: c.name }));
  }
  async logStatuses(ids: string[]) {
    return new Map(ids.filter((id) => this.logs.has(id)).map((id) => [id, this.logs.get(id)!]));
  }
  async recipientsSentSince(since: Date) {
    return new Set(this.jobs.filter((j) => j.status === "sent" && new Date(j.sent_at!) >= since).map((j) => j.customer_id)).size;
  }
  async product() {
    return { id: PRODUCT, code: "SM-125", name: "New testing", price_pence: 4500, images: ["https://x.test/a.jpg"], active: true };
  }
  async broadcastFor() {
    return { id: "bc-batches", for_date: "2026-12-22" };
  }
  async insertJobs(rows: Array<Record<string, unknown>>) {
    await new Promise((r) => setTimeout(r, 1)); // let a concurrent click interleave
    const at = this.clock.toISOString();
    const ids: string[] = [];
    for (const r of rows) {
      if (this.jobs.some((j) => j.idempotency_key === r.idempotency_key)) continue;
      const id = `j${++this.n}`;
      this.jobs.push(job({ ...(r as Partial<MessageJob>), id, status: "queued", attempts: 0, created_at: at, order_id: null }) as Row);
      ids.push(id);
    }
    return ids;
  }

  // QueueRepo
  async claim(limit: number, includeMarketing: boolean) {
    if (!includeMarketing) return [];
    const out = this.jobs.filter((j) => j.status === "queued" && (!this.scope || this.scope.has(j.id))).slice(0, limit);
    for (const j of out) {
      j.status = "sending";
      j.attempts++;
    }
    return out.map((j) => ({ ...j }));
  }
  async getCustomer(id: string) {
    return this.customers.find((c) => c.id === id) ?? null;
  }
  private row(j: MessageJob) {
    return this.jobs.find((r) => r.id === j.id)!;
  }
  async markSent(j: MessageJob, wa: string, metaStatus?: string) {
    Object.assign(this.row(j), { status: "sent", wa_message_id: wa, sent_at: this.clock.toISOString() });
    this.logs.set(j.id, metaStatus === HELD_BY_META ? HELD_BY_META : "accepted");
  }
  async markFailed(j: MessageJob, error: string, retryAt: Date | null) {
    Object.assign(this.row(j), { status: retryAt ? "queued" : "failed", last_error: error });
  }
  async markSkipped(j: MessageJob, reason: string) {
    Object.assign(this.row(j), { status: "skipped", last_error: reason });
  }
  async stopQueuedMarketing(reason: string) {
    const q = this.jobs.filter((j) => j.status === "queued" && j.kind === "marketing");
    for (const j of q) Object.assign(j, { status: "skipped", last_error: STOPPED_PREFIX + reason });
    return q.length;
  }
}

const people = (n: number) =>
  Array.from({ length: n }, (_, i) =>
    customer({ id: `c${String(i).padStart(3, "0")}`, name: `Customer ${i}`, phone_e164: `+4477009${String(i).padStart(5, "0")}`, created_at: new Date(Date.UTC(2026, 11, 1, 0, 0, i)).toISOString() }),
  );

const TEST_NUMBER = "+447700900123"; // c123 plays the owner's test phone

let world: World;
let client: MockWhatsAppClient;
const live = { testMode: false, dailyLimit: 200 };

/** One owner click: confirm the number on screen, queue it, send it with fake sends. */
async function click(cfg = live, allowed: Set<string> | null = null) {
  world.clock = new Date(world.clock.getTime() + 60_000); // clicks happen at different moments
  const before = await productBatchStats(world, PRODUCT, { ...cfg, now: world.clock });
  const { jobIds } = await enqueueNextBatch(world, { productId: PRODUCT, userId: "owner", expected: before.nextSize, ...cfg, now: world.clock });
  world.scope = new Set(jobIds);
  const r = await processQueue({
    repo: world, client, language: "en_GB", batchSize: 1000, ratePerSecond: 1e6, sleep: async () => {},
    now: () => world.clock, allowedRecipients: allowed, dailyLimit: cfg.dailyLimit,
  });
  world.scope = null;
  return { before, jobIds, r, after: await productBatchStats(world, PRODUCT, { ...cfg, now: world.clock }) };
}

const recipients = () => client.sent.map((s) => (s.payload as SendTemplateInput).to);

beforeEach(() => {
  world = new World(people(463));
  client = new MockWhatsAppClient(false);
});

describe("batches of 100 (fake sends)", () => {
  it("each click sends exactly the next 100, never the same customer twice, and the 200/day limit stops click 3", async () => {
    const s0 = await productBatchStats(world, PRODUCT, live);
    expect(s0).toMatchObject({ optedIn: 463, sent: 0, waiting: 0, left: 463, nextSize: 100, everyoneSent: false });

    const b1 = await click();
    expect(b1.jobIds).toHaveLength(100);
    expect(b1.r).toMatchObject({ sent: 100, failed: 0 });
    expect(b1.after).toMatchObject({ sent: 100, left: 363, waiting: 0, dailyLeft: 100, nextSize: 100 });
    expect(b1.after.lastBatch).toMatchObject({ size: 100, sent: 100, failed: 0, held: 0, waiting: 0 });

    const b2 = await click();
    expect(b2.after).toMatchObject({ sent: 200, left: 263, dailyLeft: 0, nextSize: 0 });

    // Third click the same day: refused, nothing queued.
    await expect(enqueueNextBatch(world, { productId: PRODUCT, userId: "owner", expected: 100, ...live, now: world.clock })).rejects.toThrow(/Daily WhatsApp limit/);

    // Next day: two more batches, then the last 63.
    world.clock = new Date(world.clock.getTime() + 25 * 3600_000);
    await click();
    await click();
    world.clock = new Date(world.clock.getTime() + 25 * 3600_000);
    const last = await click();
    expect(last.before.nextSize).toBe(63);
    expect(last.after).toMatchObject({ sent: 463, left: 0, nextSize: 0, everyoneSent: true });

    expect(client.sent).toHaveLength(463);
    expect(new Set(recipients()).size).toBe(463); // nobody twice
    console.info(`[fake sends] 463 customers -> batches ${[100, 100, 100, 100, 63].join(" + ")}; ${client.sent.length} fake messages, ${new Set(recipients()).size} distinct numbers`);
  });

  it("a double click queues one batch only", async () => {
    const both = await Promise.allSettled([
      enqueueNextBatch(world, { productId: PRODUCT, userId: "owner", expected: 100, ...live }),
      enqueueNextBatch(world, { productId: PRODUCT, userId: "owner", expected: 100, ...live }),
    ]);
    const inserted = both.map((b) => (b.status === "fulfilled" ? b.value.jobIds.length : 0));
    expect(inserted.sort()).toEqual([0, 100]);
    expect(world.jobs).toHaveLength(100);
  });

  it("the button stays locked while a batch is waiting (e.g. queued for 9am)", async () => {
    await enqueueNextBatch(world, { productId: PRODUCT, userId: "owner", expected: 100, ...live });
    const s = await productBatchStats(world, PRODUCT, live);
    expect(s).toMatchObject({ waiting: 100, nextSize: 0, everyoneSent: false });
    await expect(enqueueNextBatch(world, { productId: PRODUCT, userId: "owner", expected: 100, ...live })).rejects.toThrow(/hasn't finished: 100 waiting/);
  });

  it("refuses if the confirmed number no longer matches", async () => {
    await expect(enqueueNextBatch(world, { productId: PRODUCT, userId: "owner", expected: 463, ...live })).rejects.toBeInstanceOf(BatchError);
    expect(world.jobs).toHaveLength(0);
  });

  it("SM-125 today: 463 queued by publish show as '463 waiting'; once cancelled they count as left, not sent", async () => {
    world.customers.forEach((c) =>
      world.jobs.push(job({ id: `old-${c.id}`, customer_id: c.id, template: "new_arrival", kind: "marketing", status: "queued", attempts: 0, idempotency_key: `bc:old:${c.id}`, broadcast_id: "old", order_id: null }) as Row),
    );
    const s1 = await productBatchStats(world, PRODUCT, live);
    expect(s1).toMatchObject({ waiting: 463, sent: 0, left: 0, nextSize: 0, everyoneSent: false });

    for (const j of world.jobs) Object.assign(j, { status: "skipped", last_error: "cancelled: queued by publish, never sent" });
    const s2 = await productBatchStats(world, PRODUCT, live);
    expect(s2).toMatchObject({ waiting: 0, sent: 0, left: 463, nextSize: 100 });

    const b = await click();
    expect(b.r.sent).toBe(100);
    expect(b.after).toMatchObject({ sent: 100, left: 363 });
  });

  it("stops the batch on a Meta rate limit; the unsent are 'left' and can go in a later batch", async () => {
    client.respond = (_i, n) => {
      if (n === 31) throw new WhatsAppApiError("[130429] Rate limit hit", 400, 130429, true);
    };
    const b = await click();
    expect(b.r.sent).toBe(30);
    expect(b.r.stopped).toMatch(/rate limit/i);
    expect(b.after).toMatchObject({ sent: 30, waiting: 0, left: 433 });
    expect(b.after.lastBatch).toMatchObject({ size: 100, sent: 30, stopped: 70 });
    expect(b.after.stopReason).toMatch(/130429/);
    expect(client.sent).toHaveLength(30); // the 31st was refused, the other 69 never tried

    client.respond = undefined;
    const again = await click();
    expect(again.r.sent).toBe(100);
    expect(new Set(recipients()).size).toBe(130); // still nobody twice
  });

  it("stops on a Meta block (API access blocked) and on a quality warning", () => {
    expect(stopReasonFor(new WhatsAppApiError("[200/5258005] API access blocked", 403, 200, false, 5258005))).toMatch(/blocked/);
    expect(stopReasonFor(new WhatsAppApiError("[131048] Spam rate limit hit", 400, 131048, true))).toMatch(/quality/);
    expect(stopReasonFor(new WhatsAppApiError("[132015] Template paused", 400, 132015, false))).toMatch(/quality/);
    expect(stopReasonFor(new WhatsAppApiError("[131026] Undeliverable", 400, 131026, false))).toBeNull(); // one customer, not a stop
  });

  it("counts 'held by Meta' separately from delivered", async () => {
    client.respond = (_i, n) => (n % 4 === 0 ? { messageStatus: HELD_BY_META } : undefined);
    const b = await click();
    expect(b.r).toMatchObject({ sent: 100, held: 25 });
    expect(b.after.lastBatch).toMatchObject({ sent: 100, held: 25, delivered: 0 });
  });

  it("'everyone has had it' is false while anyone failed or is waiting", async () => {
    world = new World(people(3));
    client.respond = (i) => {
      if (i.to.endsWith("00001")) throw new WhatsAppApiError("[131026] Undeliverable", 400, 131026, false);
    };
    const b = await click();
    expect(b.after).toMatchObject({ sent: 2, failed: 1, left: 0, everyoneSent: false });
  });

  it("TEST MODE: only the test number gets a message; a test run doesn't use customers up for live", async () => {
    const test = { testMode: true, dailyLimit: 200 };
    const b = await click(test, new Set([TEST_NUMBER]));
    expect(recipients()).toEqual([]); // c123 is not in the first 100
    expect(b.after).toMatchObject({ testSkipped: 100, sent: 0, left: 363 });
    const b2 = await click(test, new Set([TEST_NUMBER]));
    expect(recipients()).toEqual([TEST_NUMBER]);
    expect(b2.after.lastBatch).toMatchObject({ sent: 1, testSkipped: 99 });
    expect(world.jobs.filter((j) => j.last_error === TEST_MODE_SKIP)).toHaveLength(199);

    const liveView = await productBatchStats(world, PRODUCT, live);
    expect(liveView).toMatchObject({ sent: 1, left: 462 }); // only the test phone really got it
  });
});

describe("saving or publishing a product never queues customers", () => {
  it("saveProduct and the product form have no path to the message queue", async () => {
    const { readFileSync } = await import("node:fs");
    const actions = readFileSync("src/app/admin/(app)/products/actions.ts", "utf8");
    const save = actions.slice(actions.indexOf("export async function saveProduct"), actions.indexOf("export async function sendTestToMe"));
    expect(save).not.toMatch(/enqueue|message_queue|broadcasts|runQueue|kickQueue/);
    expect(readFileSync("src/lib/queue/enqueue.ts", "utf8")).not.toMatch(/enqueueBroadcast/);
    expect(readFileSync("src/app/admin/(app)/products/ProductForm.tsx", "utf8")).not.toMatch(/send_choice|"now"/);
  });
});
