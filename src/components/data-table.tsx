// One table for every list in the app (table rules of the design system, 15 Dec 2026):
//   * the header stays frozen while the rows scroll;
//   * pages of 10, 20 or 50 rows;
//   * dense rows with a faint fill under the pointer;
//   * numbers line up down a column (tabular figures), codes in mono;
//   * a column can be sorted by clicking its title; an optional search box filters the rows;
//   * every column with values can be filtered from the funnel next to its title (16 Dec 2026):
//       - a short list of values (status, grade, group…): tick one or several, or "Only" for one;
//       - numbers and dates: a from / to range;
//       - long free text (names, codes): "contains".
//     Filters on different columns all apply together; ticks inside one column mean "any of these".
//   * the table always fits the page width: text wraps inside its cell instead of making the
//     table scroll sideways (16 Dec 2026). Numbers and short badges stay on one line.
//   * views (17 Dec 2026): with the views prop, a row of saved views sits above the table; a view
//     keeps the search, sort, column filters, rows per page and the table's own toolbar filters.
import { Fragment, useEffect, useMemo, useState, type ReactNode, type RefObject } from "react";
import { ArrowDown, ArrowUp, ChevronDown, ChevronLeft, ChevronRight, Filter, Search, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SavedViews, type ViewState } from "./saved-views";
import { EMPTY, ISO_DATE, chipText, headerText, isActive, kindOf, matches, valuesOf, type ColFilter, type FilterColumn, type Kind } from "./table-filter";

/** One column. The filter fields (filter, filterKind, filterLabel) are explained in table-filter.ts. */
export interface Column<T> extends FilterColumn<T> {
  cell: (row: T) => ReactNode;
  align?: "left" | "right" | "center";
  className?: string;
  /** Kept for older call sites: text wraps by default now. */
  wrap?: boolean;
  /** Keep the cell on one line (short badges, buttons). Numbers (right-aligned) never wrap. */
  nowrap?: boolean;
  /** A secondary column: hidden on screens narrower than 1280 px so the table still fits without scrolling. */
  secondary?: boolean;
}

const PAGE_SIZES = [10, 20, 50] as const;

/** Saved views of this table. extra/onExtra: the table's own toolbar filters, kept in the view too. */
export interface TableViews {
  screen: string;
  extra?: Record<string, unknown>;
  onExtra?: (extra: Record<string, unknown>) => void;
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");

/** A saved column filter, checked before use: a view saved before a column changed must not break the table. */
function readFilter(v: unknown): ColFilter | null {
  if (!isObject(v)) return null;
  if (v.kind === "values" && strings(v.picked)) return { kind: "values", picked: v.picked };
  if (v.kind === "range" && typeof v.min === "string" && typeof v.max === "string") return { kind: "range", min: v.min, max: v.max };
  if (v.kind === "text" && typeof v.q === "string") return { kind: "text", q: v.q };
  return null;
}

export function DataTable<T>({
  rows, columns, rowKey, empty = "Nothing to show.", search, searchPlaceholder = "Search", toolbar, pageSize: initialSize = 10,
  maxHeight = "34rem", label, rowClassName, expand, onRowClick, dense = false, shownRows, views,
}: {
  rows: T[];
  columns: Column<T>[];
  rowKey: (row: T, index: number) => string | number;
  empty?: ReactNode;
  /** Text a row can be found by. Shows a search box. */
  search?: (row: T) => string;
  searchPlaceholder?: string;
  toolbar?: ReactNode;
  pageSize?: (typeof PAGE_SIZES)[number];
  maxHeight?: string;
  label?: string;
  rowClassName?: (row: T) => string | undefined;
  /** Extra content shown under a row across the whole width (an opened row); null when closed. */
  expand?: (row: T) => ReactNode | null;
  onRowClick?: (row: T) => void;
  /** Narrower cell padding, for wide tables. */
  dense?: boolean;
  /** Filled with the rows left after search and filters, in their order (for a download). */
  shownRows?: RefObject<T[] | null>;
  /** Show the saved views row (see TableViews). */
  views?: TableViews;
}) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ id: string; dir: "asc" | "desc" } | null>(null);
  const [size, setSize] = useState<number>(initialSize);
  const [page, setPage] = useState(0);
  const [filters, setFilters] = useState<Record<string, ColFilter>>({});

  // The kind of filter each column offers, worked out once per set of rows.
  const kinds = useMemo(() => {
    const out: Record<string, Kind | null> = {};
    for (const c of columns) out[c.id] = kindOf(c, rows);
    return out;
  }, [columns, rows]);

  const active = columns.filter((c) => kinds[c.id] && isActive(filters[c.id]));

  // Rows after the search box and every column filter, except the one named (used for the counts
  // next to each value, so a column's own ticks don't hide its other choices).
  const filterRows = (skip?: string) => {
    const q = query.trim().toLowerCase();
    let list = q && search ? rows.filter((r) => search(r).toLowerCase().includes(q)) : rows;
    for (const c of active) {
      if (c.id === skip) continue;
      list = list.filter((r) => matches(c, filters[c.id], r));
    }
    return list;
  };

  const filtered = useMemo(() => {
    let list = filterRows();
    const col = sort && columns.find((c) => c.id === sort.id);
    if (col?.sort) {
      const get = col.sort;
      const factor = sort!.dir === "asc" ? 1 : -1;
      list = [...list].sort((a, b) => {
        const x = get(a), y = get(b);
        if (x === y) return 0;
        if (x === null) return 1; // empty values always last
        if (y === null) return -1;
        return (x < y ? -1 : 1) * factor;
      });
    }
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, query, sort, columns, search, filters, kinds]);

  if (shownRows) shownRows.current = filtered;
  const pages = Math.max(1, Math.ceil(filtered.length / size));
  useEffect(() => { setPage(0); }, [query, size, rows, filters]);
  const current = Math.min(page, pages - 1);
  const shown = filtered.slice(current * size, current * size + size);
  const from = filtered.length === 0 ? 0 : current * size + 1;

  const toggle = (id: string) =>
    setSort((s) => (s?.id !== id ? { id, dir: "desc" } : s.dir === "desc" ? { id, dir: "asc" } : null));
  const alignClass = (a?: Column<T>["align"]) => (a === "right" ? "text-right" : a === "center" ? "text-center" : "text-left");
  // Text wraps inside its cell so the table never needs a sideways scroll; numbers and badges don't.
  const wrapClass = (c: Column<T>) =>
    c.nowrap || (c.align === "right" && !c.wrap) ? "whitespace-nowrap" : "whitespace-normal [overflow-wrap:anywhere]";
  const setFilter = (id: string, f: ColFilter | null) =>
    setFilters((all) => {
      const next = { ...all };
      if (f && isActive(f)) next[id] = f; else delete next[id];
      return next;
    });
  const anyFilter = active.length > 0;

  // What a saved view keeps, and how a view is put back.
  const viewState: ViewState = { q: query, sort, filters, size, extra: views?.extra ?? {} };
  const initialView: ViewState = { size: initialSize };
  const applyView = (v: ViewState) => {
    setQuery(typeof v.q === "string" ? v.q : "");
    const s = v.sort;
    setSort(isObject(s) && columns.some((c) => c.id === s.id && c.sort) && (s.dir === "asc" || s.dir === "desc") ? { id: String(s.id), dir: s.dir } : null);
    const next: Record<string, ColFilter> = {};
    if (isObject(v.filters)) {
      for (const c of columns) {
        const f = readFilter(v.filters[c.id]);
        if (f && isActive(f)) next[c.id] = f;
      }
    }
    setFilters(next);
    setSize((PAGE_SIZES as readonly number[]).includes(Number(v.size)) ? Number(v.size) : initialSize);
    views?.onExtra?.(isObject(v.extra) ? v.extra : {});
  };

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {views && <SavedViews screen={views.screen} current={viewState} initial={initialView} onApply={applyView} />}
      {(search || toolbar) && (
        <div className="flex flex-wrap items-center gap-3">
          {search && (
            <div className="relative w-full max-w-xs">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={searchPlaceholder} aria-label={searchPlaceholder} className="h-8 bg-card pl-8" />
            </div>
          )}
          <div className="ml-auto flex flex-wrap items-center gap-2">{toolbar}</div>
        </div>
      )}
      {anyFilter && (
        <div className="flex flex-wrap items-center gap-2 text-xs" aria-label="Active filters">
          <span className="text-muted-foreground">Filtered by</span>
          {active.map((c) => (
            <span key={c.id} className="inline-flex items-center gap-1 rounded-full border bg-card py-0.5 pr-1 pl-2.5">
              <span className="font-medium">{headerText(c)}:</span>
              <span className="max-w-60 truncate">{chipText(filters[c.id])}</span>
              <button type="button" onClick={() => setFilter(c.id, null)} aria-label={`Remove the ${headerText(c)} filter`}
                className="rounded-full p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"><X className="size-3" /></button>
            </span>
          ))}
          <Button variant="ghost" size="sm" className="h-6 px-2 text-xs" onClick={() => setFilters({})}>Clear filters</Button>
        </div>
      )}
      <div className="overflow-y-auto rounded-lg border bg-card" style={{ maxHeight }}>
        <table className="w-full caption-bottom text-sm" aria-label={label}>
          <thead className="sticky top-0 z-[1] bg-card shadow-[inset_0_-1px_0_var(--border)]">
            <tr>
              {columns.map((c) => {
                const kind = kinds[c.id];
                return (
                  <th key={c.id} scope="col" aria-sort={sort?.id === c.id ? (sort.dir === "asc" ? "ascending" : "descending") : undefined}
                    className={cn("h-9 py-1 align-middle", dense ? "px-2" : "px-3", "text-xs font-medium text-muted-foreground", alignClass(c.align), c.secondary && "hidden xl:table-cell", c.className)}>
                    {/* The funnel always sits right after the column title, also on right-aligned number columns. */}
                    <span className="inline-flex items-center gap-0.5">
                      {c.sort ? (
                        // The arrow shows only once the column is sorted, so headers stay narrow and
                        // the table fits the page; the title says the header can be clicked.
                        <button type="button" onClick={() => toggle(c.id)} title={`Sort by ${headerText(c)}`}
                          className={cn("inline-flex items-center gap-0.5 rounded text-left underline-offset-2 hover:text-foreground hover:underline", c.align === "right" && "flex-row-reverse text-right")}>
                          <span>{c.header}</span>
                          {sort?.id === c.id && (sort.dir === "asc" ? <ArrowUp className="size-3 shrink-0" /> : <ArrowDown className="size-3 shrink-0" />)}
                        </button>
                      ) : <span>{c.header}</span>}
                      {kind && (
                        <ColumnFilter column={c} kind={kind} value={filters[c.id]} rows={() => filterRows(c.id)} onChange={(f) => setFilter(c.id, f)} />
                      )}
                    </span>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 ? (
              <tr><td colSpan={columns.length} className="px-3 py-8 text-center text-sm text-muted-foreground">
                {query || anyFilter ? "No row matches the search or filters." : empty}
              </td></tr>
            ) : shown.map((r, i) => {
              const extra = expand?.(r);
              return (
                <Fragment key={rowKey(r, current * size + i)}>
                  <tr onClick={onRowClick ? () => onRowClick(r) : undefined}
                    className={cn("border-b transition-colors last:border-0 hover:bg-row-hover", onRowClick && "cursor-pointer", extra && "bg-row-hover", rowClassName?.(r))}>
                    {columns.map((c) => (
                      <td key={c.id} className={cn("py-2 align-middle", dense ? "px-2" : "px-3", wrapClass(c), alignClass(c.align), c.secondary && "hidden xl:table-cell", c.className)}>
                        {c.cell(r)}
                      </td>
                    ))}
                  </tr>
                  {extra && <tr className="border-b bg-muted/40" data-detail><td colSpan={columns.length} className="px-3 py-3">{extra}</td></tr>}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground">
        <div className="flex items-center gap-2">
          <span>Rows per page</span>
          <Select value={String(size)} onValueChange={(v) => setSize(Number(v))}>
            <SelectTrigger size="sm" className="h-7 w-[4.5rem] bg-card" aria-label="Rows per page"><SelectValue /></SelectTrigger>
            <SelectContent>{PAGE_SIZES.map((n) => <SelectItem key={n} value={String(n)}>{n}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="flex items-center gap-3">
          <span className="nums">
            {from.toLocaleString("id-ID")}–{(current * size + shown.length).toLocaleString("id-ID")} of {filtered.length.toLocaleString("id-ID")}
            {filtered.length !== rows.length && <> (from {rows.length.toLocaleString("id-ID")})</>}
          </span>
          <div className="flex gap-1">
            <Button variant="outline" size="icon-sm" className="bg-card" aria-label="Previous page" disabled={current === 0} onClick={() => setPage(current - 1)}><ChevronLeft /></Button>
            <Button variant="outline" size="icon-sm" className="bg-card" aria-label="Next page" disabled={current >= pages - 1} onClick={() => setPage(current + 1)}><ChevronRight /></Button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** The funnel button in a column title and the little panel it opens. */
function ColumnFilter<T>({ column, kind, value, rows, onChange }: {
  column: Column<T>;
  kind: Kind;
  value: ColFilter | undefined;
  /** Rows left by the other filters, read only while the panel is open. */
  rows: () => T[];
  onChange: (f: ColFilter | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const on = isActive(value);
  const name = headerText(column);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={`Filter ${name}`} title={`Filter ${name}`}
          className={cn("relative shrink-0 rounded p-0.5 hover:bg-muted hover:text-foreground", on ? "text-primary" : "opacity-50 hover:opacity-100")}>
          <Filter className={cn("size-3", on && "fill-current")} />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-64 p-0 text-left font-normal" align="start" onClick={(e) => e.stopPropagation()}>
        <div className="border-b px-3 py-2 text-xs font-medium">Filter: {name}</div>
        {open && kind === "values" && <ValuesFilter column={column} rows={rows()} picked={value?.kind === "values" ? value.picked : []} onChange={onChange} />}
        {open && kind === "range" && <RangeFilter column={column} value={value?.kind === "range" ? value : undefined} onChange={onChange} rows={rows()} />}
        {open && kind === "text" && <TextFilter value={value?.kind === "text" ? value.q : ""} onChange={onChange} />}
      </PopoverContent>
    </Popover>
  );
}

function ValuesFilter<T>({ column, rows, picked, onChange }: {
  column: Column<T>; rows: T[]; picked: string[]; onChange: (f: ColFilter | null) => void;
}) {
  // Every value with how many rows (left by the other filters) carry it.
  const options = useMemo(() => {
    const count = new Map<string, number>();
    for (const r of rows) for (const v of new Set(valuesOf(column, r))) count.set(v, (count.get(v) ?? 0) + 1);
    for (const p of picked) if (!count.has(p)) count.set(p, 0);
    const order = column.filterOrder ?? [];
    const rank = (v: string) => (order.includes(v) ? order.indexOf(v) : order.length);
    return [...count.entries()].sort((a, b) => (a[0] === EMPTY ? 1 : b[0] === EMPTY ? -1
      : rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0], "id", { numeric: true })));
  }, [column, rows, picked]);
  return <ValuesPanel options={options} picked={picked} onChange={(next) => onChange(next.length ? { kind: "values", picked: next } : null)} />;
}

function RangeFilter<T>({ column, value, rows, onChange }: {
  column: Column<T>; value: { min: string; max: string } | undefined; rows: T[]; onChange: (f: ColFilter | null) => void;
}) {
  // Dates get date pickers; everything else number boxes. The hint shows the lowest and highest value.
  const span = useMemo(() => {
    const vals = rows.flatMap((r) => valuesOf(column, r)).filter((v) => v !== EMPTY);
    const dates = vals.length > 0 && vals.every((v) => ISO_DATE.test(v));
    if (dates) {
      const d = vals.map((v) => v.slice(0, 10)).sort();
      return { dates, lo: d[0], hi: d[d.length - 1] };
    }
    const n = vals.map(Number).filter((x) => !Number.isNaN(x));
    return { dates, lo: n.length ? String(Math.min(...n)) : "", hi: n.length ? String(Math.max(...n)) : "" };
  }, [column, rows]);
  return <RangePanel type={span.dates ? "date" : "number"} lo={span.lo} hi={span.hi} min={value?.min ?? ""} max={value?.max ?? ""}
    onChange={(min, max) => onChange({ kind: "range", min, max })} onClear={() => onChange(null)} />;
}

function TextFilter({ value, onChange }: { value: string; onChange: (f: ColFilter | null) => void }) {
  return (
    <div className="flex flex-col gap-2 p-3 text-xs">
      <label className="flex flex-col gap-1">Contains
        <Input autoFocus value={value} onChange={(e) => onChange({ kind: "text", q: e.target.value })} className="h-7 text-xs" />
      </label>
      <Button variant="ghost" size="sm" className="h-6 self-end px-2 text-xs" onClick={() => onChange(null)} disabled={!value}>Clear</Button>
    </div>
  );
}

/**
 * A list of values to tick: several ("any of these") or one with "Only". Shared by the table
 * column filters and the master data lists (whose values and counts come from the server).
 */
export function ValuesPanel({ options, picked, onChange }: {
  options: [string, number][]; picked: string[]; onChange: (picked: string[]) => void;
}) {
  const [find, setFind] = useState("");
  const q = find.trim().toLowerCase();
  const list = q ? options.filter(([v]) => v.toLowerCase().includes(q)) : options;
  return (
    <div className="flex flex-col">
      {options.length > 8 && (
        <div className="border-b p-2"><Input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a value" aria-label="Find a value" className="h-7 text-xs" /></div>
      )}
      <ul className="max-h-64 overflow-y-auto py-1" aria-label="Values">
        {list.map(([v, n]) => {
          const checked = picked.includes(v);
          return (
            <li key={v} className="group flex items-center gap-2 px-3 py-1 text-xs hover:bg-muted">
              <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                <input type="checkbox" className="size-3.5 accent-[var(--primary)]" checked={checked}
                  onChange={() => onChange(checked ? picked.filter((p) => p !== v) : [...picked, v])} />
                <span className={cn("min-w-0 flex-1 truncate", v === EMPTY && "text-muted-foreground italic")} title={v}>{v}</span>
              </label>
              {/* "Only": pick just this one value (single choice). */}
              <button type="button" onClick={() => onChange([v])}
                className="hidden text-[11px] text-primary hover:underline group-hover:inline focus-visible:inline">Only</button>
              <span className="nums text-muted-foreground group-hover:hidden">{n.toLocaleString("id-ID")}</span>
            </li>
          );
        })}
        {list.length === 0 && <li className="px-3 py-2 text-xs text-muted-foreground">No value matches.</li>}
      </ul>
      <div className="flex justify-between border-t px-2 py-1.5">
        <Button variant="ghost" size="sm" className="h-6 px-2 text-xs" onClick={() => onChange([...new Set([...picked, ...list.map(([v]) => v)])])}>Select all{q ? " shown" : ""}</Button>
        <Button variant="ghost" size="sm" className="h-6 px-2 text-xs" onClick={() => onChange([])} disabled={picked.length === 0}>Clear</Button>
      </div>
    </div>
  );
}

/** From / to boxes for numbers or dates. lo and hi show the lowest and highest value there is. */
export function RangePanel({ type, lo, hi, min, max, onChange, onClear }: {
  type: "date" | "number"; lo: string; hi: string; min: string; max: string;
  onChange: (min: string, max: string) => void; onClear: () => void;
}) {
  return (
    <div className="flex flex-col gap-2 p-3 text-xs">
      <div className="grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-1">From
          <Input type={type} value={min} placeholder={lo} onChange={(e) => onChange(e.target.value, max)} className="h-7 text-xs" />
        </label>
        <label className="flex flex-col gap-1">To
          <Input type={type} value={max} placeholder={hi} onChange={(e) => onChange(min, e.target.value)} className="h-7 text-xs" />
        </label>
      </div>
      {lo && <p className="text-muted-foreground">Values run from {lo} to {hi}.</p>}
      <Button variant="ghost" size="sm" className="h-6 self-end px-2 text-xs" onClick={onClear} disabled={!min && !max}>Clear</Button>
    </div>
  );
}

/**
 * A toolbar filter that takes one value or several (17 Dec 2026): the button names what is picked,
 * the panel lists every value with how many suppliers carry it ("Only" picks just one).
 */
export function MultiFilter({ label, picked, onChange, options }: {
  label: string; picked: string[]; onChange: (v: string[]) => void; options: [string, number][];
}) {
  const text = picked.length === 0 ? "all" : picked.length === 1 ? picked[0].replace(/^V\. /, "") : `${picked.length} picked`;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" aria-label={`${label}: ${picked.length === 0 ? "all" : picked.join(", ")}`}
          className={cn("h-8 max-w-60 justify-between gap-1.5 bg-card font-normal", picked.length > 0 && "border-primary text-primary")}>
          <span className="truncate"><span className={picked.length > 0 ? "" : "text-muted-foreground"}>{label}:</span> {text}</span>
          <ChevronDown className="opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-64 p-0" align="end">
        <div className="border-b px-3 py-2 text-xs font-medium">{label}: tick one or several</div>
        <ValuesPanel options={options} picked={picked} onChange={onChange} />
      </PopoverContent>
    </Popover>
  );
}
