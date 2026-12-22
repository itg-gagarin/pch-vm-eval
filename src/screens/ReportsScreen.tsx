// Reports (slice 9, F-09; REQ-020, SPEC 3.11 and Q-40): the PCH report of one run. Every role
// with reports.read opens it. Since 16 Dec 2026 (approval flow off) viewers see every run, and the
// roles that open Runs and review find the same report as a tab there (PchReport, below).
//   * #/reports          the latest run this role may see (the locked one first)
//   * #/reports/<run>    that run's report
// The table: suppliers in scope ranked by total, with the largest-value item, the four scores,
// grade, action and flags. Filters by vendor group, Local / Import and grade, each one or several
// values (17 Dec 2026); saved views keep them with the table's own search, sort and filters.
// "Download for Excel" saves the filtered rows as a CSV file. A row opens the supplier's scorecard.
import { useEffect, useMemo, useRef, useState } from "react";
import { defaultPeriod, pickRun } from "../../api/_lib/run-choice";
import { ChevronDown, Download, FileSpreadsheet, Flag } from "lucide-react";
import { api } from "../api";
import { Message, PageHeader, when } from "@/components/page";
import { DataTable, ValuesPanel } from "@/components/data-table";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { Legend } from "@/components/legend";
import { GradePill, Pill, ScorePill, type GradeBands } from "@/components/status";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { RunStatusPill, reportFlagLegend, fmt, rp, saveCsv, supplierHref, type Rule, type RunStatus } from "./runs/shared";

interface RunListItem { id: number; period: string; periodId: number; version: number; status: RunStatus }
interface TopItem { itemCode: string; description: string; poValue: number; sharePct: number | null }
export interface ReportRow {
  rank: number | null; supplierId: number; vendorCode: string; name: string; groupCode: string; groupName: string;
  countryType: string | null; topItem: TopItem | null; poValue: number; receipts: number;
  delivery: number | null; quality: number | null; responsiveness: number | null; price: number | null;
  total: number | null; grade: string | null; action: string | null; naReasons: Record<string, string> | null;
  openFlags: number; clearedFlags: number; exclusions: number;
}
interface Report {
  run: { id: number; period: string; version: number; status: RunStatus; scopeRule: Rule; lockedAt: string | null; approvedBy: string | null; settings: { gradeBands: GradeBands } };
  rows: ReportRow[];
}

const NO_GRADE = "No grade";
const GRADES = ["A", "B", "C", "D", "E", NO_GRADE];
const COUNTRIES = ["Local", "Import"];
const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

export function ReportsScreen({ initialRunId }: { initialRunId: number | null }) {
  const [runs, setRuns] = useState<RunListItem[] | null>(null);
  const [runId, setRunId] = useState<number | null>(initialRunId);
  const [error, setError] = useState("");

  // The runs this role may see; without a run in the address, the same run the Dashboard opens
  // (slice 13, C2): the newest period with a run, its final run first, else its newest draft.
  useEffect(() => {
    api<{ runs: RunListItem[]; periods: { id: number }[] }>("/api/runs").then((r) => {
      setRuns(r.runs);
      const period = defaultPeriod(r.periods, r.runs);
      setRunId((id) => id ?? pickRun(r.runs.filter((x) => x.periodId === period?.id))?.id ?? null);
    }).catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    if (runId !== null && window.location.hash !== `#/reports/${runId}`) window.history.replaceState(null, "", `#/reports/${runId}`);
  }, [runId]);

  return (
    <>
      <PageHeader title="PCH report"
        description="Suppliers in scope, ranked by total score, with the largest-value item of each. Open a row for its scorecard."
        actions={runs && runs.length > 0 && (
          <Select value={runId === null ? "" : String(runId)} onValueChange={(v) => setRunId(Number(v))}>
            <SelectTrigger className="w-72 bg-card" aria-label="Run"><SelectValue placeholder="Choose a run" /></SelectTrigger>
            <SelectContent>
              {runs.map((r) => <SelectItem key={r.id} value={String(r.id)}>{r.period} · version {r.version} · {r.status === "locked" ? "approved" : r.status}</SelectItem>)}
            </SelectContent>
          </Select>
        )} />
      <Message kind="error">{error}</Message>
      {runs && runs.length === 0 && (
        <Card><CardHeader><CardTitle>No report yet</CardTitle><CardDescription>A report appears here once the evaluator has run a period.</CardDescription></CardHeader></Card>
      )}
      {runId !== null && <PchReport key={runId} runId={runId} base="reports" />}
    </>
  );
}

/**
 * The PCH report of one run, as a card: filters, the ranked table and "Download for Excel".
 * Used on Reports and as the "PCH report" tab of Runs and review (user request 16 Dec 2026).
 * The table is sized to fit the page width without scrolling sideways: total and grade share one
 * column, and long names are cut with the full text on hover.
 */
/** embedded: inside Runs and review, which already names the run, so no title line. */
export function PchReport({ runId, base, embedded = false }: { runId: number; base: "runs" | "reports"; embedded?: boolean }) {
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState("");
  // Toolbar filters: several values each ("any of these"); none picked = all. Vendor groups go by
  // name, so a saved view still works once the SAP group codes replace the interim ones.
  const [groups, setGroups] = useState<string[]>([]);
  const [countries, setCountries] = useState<string[]>([]);
  const [grades, setGrades] = useState<string[]>([]);
  useEffect(() => {
    api<Report>(`/api/runs?run=${runId}&report=pch`).then(setReport).catch((e) => setError(e.message));
  }, [runId]);
  const pass = (r: ReportRow, skip?: "group" | "country" | "grade") =>
    (skip === "group" || groups.length === 0 || groups.includes(r.groupName)) &&
    (skip === "country" || countries.length === 0 || countries.includes(r.countryType ?? "")) &&
    (skip === "grade" || grades.length === 0 || grades.includes(r.grade ?? NO_GRADE));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const rows = useMemo(() => (report?.rows ?? []).filter((r) => pass(r)), [report, groups, countries, grades]);
  /** Each value with how many rows carry it, given the other two toolbar filters. */
  const options = (skip: "group" | "country" | "grade", key: (r: ReportRow) => string, fixed: string[] = []): [string, number][] => {
    const count = new Map<string, number>(fixed.map((v) => [v, 0]));
    for (const r of report?.rows ?? []) if (pass(r, skip)) count.set(key(r), (count.get(key(r)) ?? 0) + 1);
    const out = [...count.entries()];
    return fixed.length ? out : out.sort((a, b) => a[0].localeCompare(b[0]));
  };

  // The download takes the rows the table shows: the filters above plus any column filter or search.
  const shown = useRef<ReportRow[] | null>(null);
  const download = () => {
    if (!report) return;
    const list = shown.current ?? rows;
    const r = report.run;
    saveCsv(`PCH_report_${r.period}_v${r.version}${r.status === "locked" ? "" : `_${r.status}`}.csv`,
      ["Rank", "Vendor code", "Supplier", "Vendor group", "Local / Import", "Largest-value item", "Item description", "Item PO value (IDR)", "Item share of PO value %",
        "PO value (IDR)", "Receipt lines", "Delivery", "Quality", "Responsiveness", "Price", "Total", "Grade", "Action", "Open flags", "Cleared flags", "Excluded lines"],
      list.map((x) => [x.rank ?? "", x.vendorCode, x.name, x.groupName, x.countryType ?? "", x.topItem?.itemCode ?? "", x.topItem?.description ?? "", x.topItem?.poValue ?? "", x.topItem?.sharePct ?? "",
        x.poValue, x.receipts, x.delivery ?? "n/a", x.quality ?? "n/a", x.responsiveness ?? "n/a", x.price ?? "n/a", x.total ?? "", x.grade ?? "", x.action ?? (x.naReasons?.total ?? ""),
        x.openFlags, x.clearedFlags, x.exclusions]));
  };

  const bands = report?.run.settings.gradeBands;
  if (error) return <Message kind="error">{error}</Message>;
  if (!report) return <p className="py-10 text-center text-sm text-muted-foreground">Loading…</p>;
  const open = (r: ReportRow) => supplierHref(report.run.id, r.supplierId, base);
  return (
        <Card>
          {!embedded && <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-4">
            <div className="space-y-1.5">
              <CardTitle className="flex flex-wrap items-center gap-2">{report.run.period} · version {report.run.version} <RunStatusPill status={report.run.status} /></CardTitle>
              <CardDescription>
                Scope rule {report.run.scopeRule} · {report.rows.length} suppliers in scope
                {report.run.lockedAt && ` · approved by ${report.run.approvedBy ?? "the Div. Head"}, ${when(report.run.lockedAt)}`}
                {report.run.status === "draft" && " · draft: the numbers change if the evaluator reviews or runs again"}
              </CardDescription>
            </div>
            <Button variant="outline" className="bg-card" onClick={download} disabled={rows.length === 0}><Download /> Download for Excel</Button>
          </CardHeader>}
          <CardContent>
            <DataTable dense rows={rows} shownRows={shown} rowKey={(r) => r.supplierId} label="PCH report" pageSize={20} maxHeight="44rem"
              views={{
                screen: "pch-report",
                extra: { groups, countries, grades },
                onExtra: (x) => { setGroups(list(x.groups)); setCountries(list(x.countries)); setGrades(list(x.grades)); },
              }}
              search={(r) => `${r.vendorCode} ${r.name} ${r.topItem?.itemCode ?? ""} ${r.topItem?.description ?? ""}`} searchPlaceholder="Search supplier or item"
              empty="No supplier matches these filters."
              onRowClick={(r) => { window.location.hash = open(r); }}
              toolbar={<>
                <MultiFilter label="Vendor group" picked={groups} onChange={setGroups} options={options("group", (r) => r.groupName)} />
                <MultiFilter label="Local / Import" picked={countries} onChange={setCountries} options={options("country", (r) => r.countryType ?? "", COUNTRIES)} />
                <MultiFilter label="Grade" picked={grades} onChange={setGrades} options={options("grade", (r) => r.grade ?? NO_GRADE, GRADES)} />
                {embedded && <Button variant="outline" className="bg-card" onClick={download} disabled={rows.length === 0} title="Download for Excel"><Download /> Excel</Button>}
              </>}
              columns={[
                { id: "rank", header: "#", align: "right", sort: (r) => r.rank, cell: (r) => <span className="nums font-medium">{r.rank ?? "–"}</span> },
                { id: "supplier", header: "Supplier · group", sort: (r) => r.name, filter: (r) => r.countryType, filterLabel: "Local / Import", cell: (r) => (
                  <a href={open(r)} className="leading-tight hover:underline" onClick={(e) => e.stopPropagation()}>
                    <span className="block max-w-40 truncate font-medium" title={r.name}>{r.name}</span>
                    <span className="block max-w-40 truncate text-xs text-muted-foreground" title={`${r.groupName} · ${r.countryType ?? ""}`}><span className="font-mono">{r.vendorCode}</span> · {r.groupName.replace(/^V\. /, "")} · {r.countryType ?? ""}</span>
                  </a>) },
                { id: "item", header: "Largest-value item", secondary: true, sort: (r) => r.topItem?.sharePct ?? null, filter: (r) => (r.topItem ? `${r.topItem.description} · ${r.topItem.itemCode}` : null), cell: (r) => r.topItem ? (
                  <span className="leading-tight" title={`${r.topItem.description}: ${rp(r.topItem.poValue)}`}>
                    <span className="block max-w-36 truncate">{r.topItem.description}</span>
                    <span className="block max-w-36 truncate text-xs text-muted-foreground"><span className="font-mono">{r.topItem.itemCode}</span> · <span className="nums">{r.topItem.sharePct === null ? "–" : `${fmt(r.topItem.sharePct, 1)}%`}</span></span>
                  </span>) : <span className="text-muted-foreground">–</span> },
                { id: "po", header: "PO value (Rp)", secondary: true, className: "max-w-28", align: "right", sort: (r) => r.poValue, cell: (r) => <span className="nums">{Math.round(r.poValue).toLocaleString("id-ID")}</span> },
                { id: "d", header: "Deliv.", align: "right", sort: (r) => r.delivery, cell: (r) => <ScorePill value={r.delivery} bands={bands} reason={r.naReasons?.delivery} /> },
                { id: "q", header: "Quality", align: "right", sort: (r) => r.quality, cell: (r) => <ScorePill value={r.quality} bands={bands} reason={r.naReasons?.quality} /> },
                { id: "r", header: "Resp.", align: "right", sort: (r) => r.responsiveness, cell: (r) => <ScorePill value={r.responsiveness} bands={bands} reason={r.naReasons?.responsiveness} /> },
                { id: "p", header: "Price", align: "right", sort: (r) => r.price, cell: (r) => <ScorePill value={r.price} bands={bands} reason={r.naReasons?.price} /> },
                { id: "total", header: "Total · grade", align: "right", sort: (r) => r.total, filter: (r) => r.grade ?? "No grade", filterLabel: "Grade", cell: (r) => (
                  <span className="inline-flex items-center justify-end gap-2">
                    <span className="nums font-semibold" title={r.total === null ? r.naReasons?.total : undefined}>{r.total === null ? "n/a" : fmt(r.total, 1)}</span>
                    <GradePill grade={r.grade} title={r.action ?? r.naReasons?.total} />
                  </span>) },
                { id: "flags", header: "Flags", sort: (r) => r.openFlags * 1000 + r.clearedFlags, filter: (r) => (r.openFlags > 0 ? "Open flag" : r.clearedFlags > 0 ? "Cleared only" : "No flag"), cell: (r) => r.openFlags + r.clearedFlags === 0 ? <span className="text-muted-foreground">–</span> : (
                  <span className="flex gap-1">
                    {r.openFlags > 0 && <Pill tone="warn" icon={<Flag />} title={`${r.openFlags} open flag${r.openFlags === 1 ? "" : "s"}`}>{r.openFlags}</Pill>}
                    {r.clearedFlags > 0 && <Pill tone="good" title={`${r.clearedFlags} cleared flag${r.clearedFlags === 1 ? "" : "s"}`}>{r.clearedFlags} ✓</Pill>}
                  </span>) },
              ]} />
            <p className="mt-3 flex items-start gap-1.5 text-xs text-muted-foreground">
              <FileSpreadsheet className="mt-px size-3.5 shrink-0" />
              Flags: open (amber) and cleared (green). Ranked by total, highest first; equal totals by PO value. A supplier with no total (held by a flag) has no rank and comes last.
              Largest-value item: the item with the highest IDR PO value in the period, with its share of the supplier's PO value. The download keeps every filter and search and opens in Excel.
            </p>
            <div className="mt-3"><Legend title="What do the flags mean?" items={reportFlagLegend()} /></div>
          </CardContent>
        </Card>
  );
}

/**
 * A toolbar filter that takes one value or several (17 Dec 2026): the button names what is picked,
 * the panel lists every value with how many suppliers carry it ("Only" picks just one).
 */
function MultiFilter({ label, picked, onChange, options }: {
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
