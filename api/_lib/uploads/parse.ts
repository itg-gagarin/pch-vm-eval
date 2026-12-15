// Reads CSV text and the numbers and dates inside it. No database here, so it is easy to test.
//
// Why CSV and not Excel: reading .xlsx needs an extra library (CLAUDE.md section 9: few libraries).
// Excel saves any sheet as CSV ("Save As > CSV"). See docs/DECISIONS.md.

export type Delimiter = ";" | "," | "\t";
/** id = Indonesian Excel (1.234,56). en = English Excel (1,234.56). */
export type NumberFormat = "id" | "en";

export interface ParsedCsv {
  delimiter: Delimiter;
  header: string[];
  /** Data records. rowNo is the row number in the spreadsheet: the header is row 1. */
  records: { rowNo: number; cells: string[] }[];
}

/** Picks the delimiter that appears most often in the header line, outside quotes. */
export function detectDelimiter(text: string): Delimiter {
  const counts: Record<Delimiter, number> = { ";": 0, ",": 0, "\t": 0 };
  let inQuotes = false;
  for (const ch of text) {
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes && (ch === "\n" || ch === "\r")) break;
    else if (!inQuotes && ch in counts) counts[ch as Delimiter]++;
  }
  // Ties go to ";" first: it is what Indonesian Excel writes.
  return (Object.keys(counts) as Delimiter[]).reduce((best, d) => (counts[d] > counts[best] ? d : best), ";" as Delimiter);
}

/**
 * Splits CSV text into rows of cells (RFC 4180: quotes may hold delimiters, line breaks and "" for a quote).
 * Blank lines are skipped but still counted, so row numbers match the spreadsheet.
 */
export function parseCsv(input: string): ParsedCsv {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input; // drop the byte-order mark Excel adds
  const delimiter = detectDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  let i = 0;
  const endRow = () => {
    row.push(cell);
    rows.push(row);
    row = [];
    cell = "";
  };
  while (i < text.length) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i += 2; continue; }
        inQuotes = false;
      } else {
        cell += ch;
      }
      i++;
      continue;
    }
    if (ch === '"' && cell === "") { inQuotes = true; i++; continue; }
    if (ch === delimiter) { row.push(cell); cell = ""; i++; continue; }
    if (ch === "\r" || ch === "\n") {
      endRow();
      i += ch === "\r" && text[i + 1] === "\n" ? 2 : 1;
      continue;
    }
    cell += ch;
    i++;
  }
  if (cell !== "" || row.length > 0) endRow();

  const header = (rows[0] ?? []).map((h) => h.trim());
  const records: ParsedCsv["records"] = [];
  for (let r = 1; r < rows.length; r++) {
    const cells = rows[r];
    if (cells.every((c) => c.trim() === "")) continue; // blank line
    records.push({ rowNo: r + 1, cells });
  }
  return { delimiter, header, records };
}

/** The number format a file most likely uses: ";" files come from Indonesian Excel. */
export function defaultNumberFormat(delimiter: Delimiter): NumberFormat {
  return delimiter === ";" ? "id" : "en";
}

const NUMBER_PATTERNS: Record<NumberFormat, RegExp[]> = {
  // 1.234.567,89  or  1234567,89  or  1234567
  id: [/^-?\d{1,3}(\.\d{3})+(,\d+)?$/, /^-?\d+(,\d+)?$/],
  // 1,234,567.89  or  1234567.89  or  1234567
  en: [/^-?\d{1,3}(,\d{3})+(\.\d+)?$/, /^-?\d+(\.\d+)?$/],
};

/**
 * Reads a number written in the given format and returns it in plain form ("1234.5"),
 * kept as text so no precision is lost on the way to the database. Returns null if it is not a number.
 * "12.5" in Indonesian format is refused rather than guessed: a dot there separates thousands.
 */
export function parseNumber(raw: string, format: NumberFormat): string | null {
  const s = raw.trim().replace(/[\s ]/g, "");
  if (!NUMBER_PATTERNS[format].some((p) => p.test(s))) return null;
  const plain = format === "id" ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  return plain.replace(/^(-?)0+(?=\d)/, "$1");
}

/** Whole numbers only (line numbers, days, SAP DocEntry). */
export function parseInteger(raw: string, format: NumberFormat): number | null {
  const n = parseNumber(raw, format);
  if (n === null || !/^-?\d+$/.test(n)) return null;
  const v = Number(n);
  return Number.isSafeInteger(v) && Math.abs(v) <= 2_147_483_647 ? v : null;
}

/**
 * Reads a date as yyyy-mm-dd. Accepted: 2026-01-31, 31/01/2026, 31.01.2026, 31-01-2026
 * (day first, as Indonesian Excel writes it), optionally followed by a midnight time.
 * Month-first (US) dates are not accepted: 01/02/2026 is always 1 February.
 */
export function parseDate(raw: string): string | null {
  const s = raw.trim().replace(/\s+0{1,2}:00(:00)?$/, "");
  let y: number, m: number, d: number;
  let match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (match) {
    [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  } else {
    match = /^(\d{1,2})([/.-])(\d{1,2})\2(\d{4})$/.exec(s);
    if (!match) return null;
    [d, m, y] = [Number(match[1]), Number(match[3]), Number(match[4])];
  }
  if (y < 1990 || y > 2100) return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null; // 31/02 etc.
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}
