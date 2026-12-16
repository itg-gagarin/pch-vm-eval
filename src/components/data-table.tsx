// One table for every list in the app (table rules of the design system, 15 Dec 2026):
//   * the header stays frozen while the rows scroll;
//   * pages of 10, 20 or 50 rows;
//   * dense rows with a faint fill under the pointer;
//   * numbers line up down a column (tabular figures), codes in mono;
//   * a column can be sorted by clicking its title; an optional search box filters the rows.
import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, ChevronsUpDown, Search } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export interface Column<T> {
  id: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  /** Value used to sort; leave out to make the column unsortable. */
  sort?: (row: T) => string | number | null;
  align?: "left" | "right" | "center";
  className?: string;
  /** Let long text wrap instead of staying on one line. */
  wrap?: boolean;
}

const PAGE_SIZES = [10, 20, 50] as const;

export function DataTable<T>({
  rows, columns, rowKey, empty = "Nothing to show.", search, searchPlaceholder = "Search", toolbar, pageSize: initialSize = 10,
  maxHeight = "34rem", label, rowClassName, expand, onRowClick, dense = false,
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
  /** Narrower cell padding, for wide tables that must fit the page without scrolling sideways. */
  dense?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ id: string; dir: "asc" | "desc" } | null>(null);
  const [size, setSize] = useState<number>(initialSize);
  const [page, setPage] = useState(0);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    let list = q && search ? rows.filter((r) => search(r).toLowerCase().includes(q)) : rows;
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
  }, [rows, query, sort, columns, search]);

  const pages = Math.max(1, Math.ceil(filtered.length / size));
  useEffect(() => { setPage(0); }, [query, size, rows]);
  const current = Math.min(page, pages - 1);
  const shown = filtered.slice(current * size, current * size + size);
  const from = filtered.length === 0 ? 0 : current * size + 1;

  const toggle = (id: string) =>
    setSort((s) => (s?.id !== id ? { id, dir: "desc" } : s.dir === "desc" ? { id, dir: "asc" } : null));
  const alignClass = (a?: Column<T>["align"]) => (a === "right" ? "text-right" : a === "center" ? "text-center" : "text-left");

  return (
    <div className="flex flex-col gap-3">
      {(search || toolbar) && (
        <div className="flex flex-wrap items-center gap-3">
          {search && (
            <div className="relative w-full max-w-xs">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={searchPlaceholder} aria-label={searchPlaceholder} className="h-8 bg-card pl-8" />
            </div>
          )}
          <div className="ml-auto flex items-center gap-2">{toolbar}</div>
        </div>
      )}
      <div className="overflow-auto rounded-lg border bg-card" style={{ maxHeight }}>
        <table className="w-full caption-bottom text-sm" aria-label={label}>
          <thead className="sticky top-0 z-[1] bg-card shadow-[inset_0_-1px_0_var(--border)]">
            <tr>
              {columns.map((c) => (
                <th key={c.id} scope="col" aria-sort={sort?.id === c.id ? (sort.dir === "asc" ? "ascending" : "descending") : undefined}
                  className={cn("h-9 align-middle", dense ? "px-2" : "px-3", " text-xs font-medium whitespace-nowrap text-muted-foreground", alignClass(c.align), c.className)}>
                  {c.sort ? (
                    <button type="button" onClick={() => toggle(c.id)}
                      className={cn("inline-flex items-center gap-1 rounded hover:text-foreground", c.align === "right" && "flex-row-reverse")}>
                      {c.header}
                      {sort?.id === c.id ? (sort.dir === "asc" ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />) : <ChevronsUpDown className="size-3 opacity-40" />}
                    </button>
                  ) : c.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 ? (
              <tr><td colSpan={columns.length} className="px-3 py-8 text-center text-sm text-muted-foreground">{query ? "No row matches the search." : empty}</td></tr>
            ) : shown.map((r, i) => {
              const extra = expand?.(r);
              return (
                <Fragment key={rowKey(r, current * size + i)}>
                  <tr onClick={onRowClick ? () => onRowClick(r) : undefined}
                    className={cn("border-b transition-colors last:border-0 hover:bg-row-hover", onRowClick && "cursor-pointer", extra && "bg-row-hover", rowClassName?.(r))}>
                    {columns.map((c) => (
                      <td key={c.id} className={cn("py-2 align-middle", dense ? "px-2" : "px-3", c.wrap ? "whitespace-normal" : "whitespace-nowrap", alignClass(c.align), c.className)}>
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
          <span className="nums">{from.toLocaleString("id-ID")}–{(current * size + shown.length).toLocaleString("id-ID")} of {filtered.length.toLocaleString("id-ID")}</span>
          <div className="flex gap-1">
            <Button variant="outline" size="icon-sm" className="bg-card" aria-label="Previous page" disabled={current === 0} onClick={() => setPage(current - 1)}><ChevronLeft /></Button>
            <Button variant="outline" size="icon-sm" className="bg-card" aria-label="Next page" disabled={current >= pages - 1} onClick={() => setPage(current + 1)}><ChevronRight /></Button>
          </div>
        </div>
      </div>
    </div>
  );
}
