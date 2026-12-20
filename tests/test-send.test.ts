import { describe, expect, it } from "vitest";
import { sendNewArrivalTest } from "@/lib/whatsapp/test-send";
import { MockWhatsAppClient, type SendTemplateInput } from "@/lib/whatsapp/client";

/** Tiny fake of the supabase query builder: enough for customers/products/message_log. */
function fakeDb(tables: Record<string, Record<string, unknown>[]>) {
  const inserts: Array<{ table: string; row: unknown }> = [];
  const from = (table: string) => {
    let rows = [...(tables[table] ?? [])];
    const q = {
      select: () => q,
      eq: (col: string, v: unknown) => ((rows = rows.filter((r) => r[col] === v)), q),
      order: () => q,
      limit: async () => ({ data: rows, error: null }),
      maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
      insert: async (row: unknown) => (inserts.push({ table, row }), { error: null }),
    };
    return q;
  };
  return { db: { from } as never, inserts };
}

const img = "https://x.supabase.co/storage/v1/object/public/style-mantra-products/products/a.jpg";
const data = {
  customers: [{ id: "c1", name: "Aisha Khan", phone_e164: "+447700900123", opted_in: true, opted_out_at: null }],
  products: [{ id: "p1", code: "SM-119", name: "Rose Abaya", price_pence: 4500, images: [img], active: true }],
};
const opts = { phone: "07700 900123", product: { id: "p1" }, template: "new_arrival", language: "en_GB" };

describe("sendNewArrivalTest (wa:test + admin test button)", () => {
  it("sends the same template, language, components and public image as the queue", async () => {
    const { db, inserts } = fakeDb(data);
    const client = new MockWhatsAppClient(false);
    const res = await sendNewArrivalTest(db, client, opts);
    const sent = client.sent[0]!.payload as SendTemplateInput;
    expect(sent.to).toBe("+447700900123");
    expect(sent.template).toBe("new_arrival");
    expect(sent.language).toBe("en_GB");
    expect(sent.components[0]).toEqual({ type: "header", parameters: [{ type: "image", image: { link: img } }] });
    expect(sent.components[1]).toMatchObject({ type: "body", parameters: [{ parameter_name: "name", text: "Aisha" }, { text: "Rose Abaya (SM-119)" }, { text: "£45" }] });
    expect(sent.components[2]).toMatchObject({ sub_type: "url", parameters: [{ text: expect.stringMatching(/^p\/SM-119\?ref=wa_na_\d{8}$/) }] });
    expect(res.messageId).toMatch(/^wamid\./);
    expect(res.request.to).not.toContain("900123"); // masked for display
    expect(inserts).toEqual([{ table: "message_log", row: expect.objectContaining({ customer_id: "c1", status: "accepted", error: "test send" }) }]);
  });

  it("refuses numbers that haven't opted in, and sends nothing", async () => {
    const { db } = fakeDb({ ...data, customers: [{ ...data.customers[0]!, opted_in: false }] });
    const client = new MockWhatsAppClient(false);
    await expect(sendNewArrivalTest(db, client, opts)).rejects.toThrow(/not opted in/);
    expect(client.sent).toHaveLength(0);
  });

  it("dry run builds the request without sending", async () => {
    const { db, inserts } = fakeDb(data);
    const res = await sendNewArrivalTest(db, null, { ...opts, dryRun: true });
    expect(res.messageId).toBeUndefined();
    expect(res.request.components).toHaveLength(4);
    expect(inserts).toHaveLength(0);
  });
});
