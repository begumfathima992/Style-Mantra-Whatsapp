import { describe, expect, it } from "vitest";
import { maskRaw, normalisePhoneCell, parseCustomerRows } from "@/lib/customer-import";

const ok = (cell: unknown) => {
  const r = normalisePhoneCell(cell);
  return r.ok ? r.e164 : `ERR ${r.reason}`;
};

describe("normalisePhoneCell", () => {
  it.each([
    [7700900123, "+447700900123"], // Excel number, leading 0 lost
    ["07700 900123", "+447700900123"],
    ["07700-900-123", "+447700900123"],
    ["(07700) 900123", "+447700900123"],
    ["+44 (0)7700 900123", "+447700900123"],
    ["447700900123", "+447700900123"],
    ["0044 7700 900123", "+447700900123"],
    ["+44 07700 900123", "+447700900123"],
    ["+92 300 1234567", "+923001234567"], // international with + kept
  ])("%s -> %s", (cell, want) => expect(ok(cell)).toBe(want));

  it.each([
    [null, "blank"],
    ["", "blank"],
    ["leyla mum", "letters"],
    [770090012, "too short"],
    [2079460000, "landline"],
    ["020 7946 0000", "landline"],
    ["923001234567", "unknown format"], // no +: country unclear
  ])("%s is rejected (%s)", (cell, why) => expect(ok(cell)).toMatch(new RegExp(why)));

  it("picks the mobile out of a cell with several numbers", () => {
    expect(normalisePhoneCell("020 7946 0000, 07700 900123")).toEqual({ ok: true, e164: "+447700900123", note: "used 1 of 2 numbers in the cell" });
  });
});

describe("parseCustomerRows", () => {
  const header = ["CUSTOMER NAME", "PHONE", null, "EMAIL", "DESCRIPTION", "DEMAND", "calls 02/03/12"];
  it("validates, dedupes (filling gaps from later rows) and reports by row", () => {
    const res = parseCustomerRows([
      header,
      ["Aisha  Khan", 7700900123, null, "AISHA@Example.com", "Bridal", null, "x"],
      ["No Phone", null, null, null, null, null, null],
      ["Dup", "07700 900123", null, null, "ignored", "Lehenga size 12", null],
      ["Bad email", "07700 900124", null, "not-an-email", null, null, null],
      ["Landline", 2079460000, null, null, null, null, null],
    ]);
    expect(res.valid).toEqual([
      { row: 2, phone: "+447700900123", name: "Aisha Khan", email: "aisha@example.com", description: "Bridal", demand: "Lehenga size 12" },
      { row: 5, phone: "+447700900124", name: "Bad email", email: null, description: "From EMAIL column: not-an-email", demand: null },
    ]);
    expect(res.duplicates).toEqual([{ row: 4, firstRow: 2 }]);
    expect(res.invalid.map((i) => [i.row, i.reason])).toEqual([[3, "blank"], [6, "UK landline (WhatsApp needs a mobile)"]]);
    expect(res.emailsMovedToNotes).toBe(1);
  });

  it("reports missing required columns", () => {
    expect(parseCustomerRows([["NAME", "TEL"]]).missingColumns).toEqual(["CUSTOMER NAME", "PHONE"]);
  });

  it("masks numbers for logs", () => {
    expect(maskRaw(7700900123)).toBe("•••••••123");
    expect(maskRaw("leyla mum")).toBe("(text)");
    expect(maskRaw(null)).toBe("(blank)");
  });
});
