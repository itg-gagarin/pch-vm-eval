import { describe, expect, it } from "vitest";
import { detectDelimiter, parseCsv, parseDate, parseInteger, parseNumber } from "../api/_lib/uploads/parse";
import { TEMPLATES, normalizeHeader, templateHeader } from "../api/_lib/uploads/templates";

describe("CSV reading", () => {
  it("finds the delimiter from the header line", () => {
    expect(detectDelimiter("a;b;c\n1,5;2;3")).toBe(";");
    expect(detectDelimiter("a,b,c\n1;2;3")).toBe(",");
    expect(detectDelimiter("a\tb\tc")).toBe("\t");
    expect(detectDelimiter('"x;y",b,c')).toBe(","); // a delimiter inside quotes does not count
  });

  it("reads quotes, doubled quotes, line breaks in cells, CRLF and Excel's byte-order mark", () => {
    const csv = parseCsv('﻿name;note\r\n"PT A; Tbk";"says ""hi"""\r\n"two\nlines";x\r\n');
    expect(csv.delimiter).toBe(";");
    expect(csv.header).toEqual(["name", "note"]);
    expect(csv.records).toEqual([
      { rowNo: 2, cells: ["PT A; Tbk", 'says "hi"'] },
      { rowNo: 3, cells: ["two\nlines", "x"] },
    ]);
  });

  it("skips blank lines but keeps spreadsheet row numbers", () => {
    const csv = parseCsv("a;b\n1;2\n\n;\n3;4");
    expect(csv.records.map((r) => r.rowNo)).toEqual([2, 5]);
  });

  it("matches header names loosely", () => {
    expect(normalizeHeader(" Vendor Code ")).toBe("vendor_code");
    expect(normalizeHeader("PO-No")).toBe("po_no");
  });

  it("template download is the header only, never sample data", () => {
    expect(templateHeader("holiday", ";")).toBe("date;name\r\n");
    for (const t of Object.values(TEMPLATES)) expect(new Set(t.columns.map((c) => c.name)).size).toBe(t.columns.length);
  });
});

describe("numbers", () => {
  it("Indonesian format: dot for thousands, comma for decimals", () => {
    expect(parseNumber("12.500.000,00", "id")).toBe("12500000.00");
    expect(parseNumber("1.000", "id")).toBe("1000");
    expect(parseNumber("0,5", "id")).toBe("0.5");
    expect(parseNumber("-3", "id")).toBe("-3");
    expect(parseNumber("12.5", "id")).toBeNull(); // English writing in an Indonesian file: refused, not guessed
  });

  it("English format: comma for thousands, dot for decimals", () => {
    expect(parseNumber("12,500,000.00", "en")).toBe("12500000.00");
    expect(parseNumber("1,000", "en")).toBe("1000");
    expect(parseNumber("12,5", "en")).toBeNull();
    expect(parseNumber("abc", "en")).toBeNull();
    expect(parseNumber("", "en")).toBeNull();
  });

  it("whole numbers", () => {
    expect(parseInteger("0", "id")).toBe(0);
    expect(parseInteger("1.234", "id")).toBe(1234);
    expect(parseInteger("1,5", "id")).toBeNull();
    expect(parseInteger("99999999999", "en")).toBeNull();
  });
});

describe("dates", () => {
  it("day first, as Indonesian Excel writes them, or ISO", () => {
    expect(parseDate("05/01/2026")).toBe("2026-01-05");
    expect(parseDate("5.1.2026")).toBe("2026-01-05");
    expect(parseDate("31-12-2026")).toBe("2026-12-31");
    expect(parseDate("2026-01-05")).toBe("2026-01-05");
    expect(parseDate("05/01/2026 00:00:00")).toBe("2026-01-05");
  });

  it("refuses dates that do not exist or are not dates", () => {
    expect(parseDate("31/02/2026")).toBeNull();
    expect(parseDate("13/13/2026")).toBeNull();
    expect(parseDate("01/02/26")).toBeNull(); // two-digit year: ambiguous
    expect(parseDate("tomorrow")).toBeNull();
    expect(parseDate("05/01/2026 14:30")).toBeNull(); // a time of day: probably the wrong column
  });
});
