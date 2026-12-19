import { describe, expect, it } from "vitest";
import { toE164 } from "@/lib/phone";
import { parsePounds, formatPence } from "@/lib/format";
import { newArrivalParams, orderParams } from "@/lib/messages";
import { parseCustomerCsv } from "@/lib/csv-import";
import { canTransition } from "@/lib/order-status";
import { order } from "./helpers";

describe("phone", () => {
  it.each([
    ["07700 900123", "+447700900123"],
    ["+44 (0)7700 900123", "+447700900123"],
    ["447700900123", "+447700900123"],
    ["0044 7700 900123", "+447700900123"],
    ["+92 300 1234567", "+923001234567"],
    ["12345", null],
    ["07700", null],
  ])("%s -> %s", (input, out) => expect(toE164(input)).toBe(out));
});

describe("money", () => {
  it("parses and formats", () => {
    expect(parsePounds("65")).toBe(6500);
    expect(parsePounds("£64.99")).toBe(6499);
    expect(parsePounds("6.5.0")).toBeNull();
    expect(formatPence(6500)).toBe("£65");
    expect(formatPence(6499)).toBe("£64.99");
  });
});

describe("new arrival params", () => {
  const p = (code: string, price: number) => ({ code, name: `Dress ${code}`, price_pence: price, images: [`https://x.test/${code}.jpg`] });
  it("single product links to the product page", () => {
    const r = newArrivalParams({ name: "Aisha Khan" }, [p("SM-101", 6500)], "2026-12-14");
    expect(r).toMatchObject({ name: "Aisha", price: "£65", url_suffix: "p/SM-101?ref=wa_na_20261214", reserve_payload: "RESERVE:SM-101" });
  });
  it("combined send links to the day page with 'from' price", () => {
    const r = newArrivalParams({ name: "" }, [p("SM-101", 6500), p("SM-102", 4500), p("SM-103", 8000), p("SM-104", 9000)], "2026-12-14");
    expect(r.name).toBe("there");
    expect(r.product).toBe("4 new pieces: Dress SM-101, Dress SM-102 and 2 more");
    expect(r.price).toBe("from £45");
    expect(r.url_suffix).toBe("new/2026-12-14?ref=wa_na_20261214");
  });
});

describe("order params", () => {
  it("explains collection vs delivery", () => {
    expect(orderParams("order_confirmed", order(), { name: "Aisha" }).fulfilment).toMatch(/Collection/);
    expect(orderParams("order_confirmed", order({ fulfilment: "delivery", address: { postal_code: "IG1 2AA" } }), { name: "Aisha" }).fulfilment).toMatch(/IG1 2AA/);
    expect(orderParams("order_shipped", order({ tracking: "TT1GB" }), { name: "A" }).tracking).toBe("TT1GB");
  });
});

describe("csv import", () => {
  it("keeps only opted-in rows with valid phones, dedupes", () => {
    const csv = "Name,Phone,Opted In\nAisha,07700 900123,yes\nBushra,07700 900124,no\nCara,123,yes\nAisha again,+447700900123,yes\nDina,07700900125,TRUE\n";
    const r = parseCustomerCsv(csv);
    expect(r.candidates.map((c) => c.phone)).toEqual(["+447700900123", "+447700900125"]);
    expect(r).toMatchObject({ skippedNoConsent: 1, skippedBadPhone: 1, duplicatesInFile: 1 });
  });
  it("refuses a file with no consent column", () => {
    expect(parseCustomerCsv("name,phone\nA,07700900123").missingColumns).toEqual(["consent"]);
  });
});

describe("order transitions", () => {
  it("only allows sensible staff moves", () => {
    expect(canTransition("ready", { status: "paid", fulfilment: "collect" })).toBe(true);
    expect(canTransition("ready", { status: "paid", fulfilment: "delivery" })).toBe(false);
    expect(canTransition("shipped", { status: "paid", fulfilment: "delivery" })).toBe(true);
    expect(canTransition("collected", { status: "paid", fulfilment: "collect" })).toBe(false);
    expect(canTransition("collected", { status: "ready", fulfilment: "collect" })).toBe(true);
    expect(canTransition("ready", { status: "pending", fulfilment: "collect" })).toBe(false);
  });
});
