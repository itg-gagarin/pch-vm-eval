// Runs and scope (F-03 to F-07; REQ-008 to REQ-015). The evaluator starts a draft run for a period
// with approved settings. The screen shows the AND / OR comparison side by side (SPEC 3.3), how the
// four scores spread over the suppliers in scope, and lists: in scope, only OR adds, out of scope,
// Delivery lines not counted yet, the non-standard price review list, and data issues.
// Each supplier opens its own page (#/runs/<run>/supplier/<supplier>).
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ChevronRight, Download, Flag, Play, TriangleAlert } from "lucide-react";
import { api } from "../api";
import { can, type Role } from "../../api/_lib/permissions";
import { Message, PageHeader, num, when } from "@/components/page";
import { DataTable, type Column } from "@/components/data-table";
import { Pill, ScorePill, TONE_BAR, TONE_WORD, scoreTone, type Tone } from "@/components/status";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Avatar, DeliveryResult, METRICS, RunStatusPill, ScopePill, fmt, rp, supplierHref,
  type DeliveryLine, type PriceLine, type Rule, type RunSettings, type RunStatus, type SupplierRow,
} from "./runs/shared";

interface RunListItem { id: number; period: string; periodId: number; version: number; status: RunStatus; scopeRule: Rule; suppliers: number; createdAt: string; createdBy: string }
interface PeriodItem { id: number; code: string; hasApprovedSettings: boolean }
interface Side { suppliers: number; poValue: number; poValuePct: number | null }
interface RunDetail {
  run: {
    id: number; period: string; version: number; status: RunStatus; jobStatus: string; scopeRule: Rule; settingSetId: number;
    dataCutoff: string | null; createdAt: string; createdBy: string; settings: RunSettings;
  };
  comparison: { totalPoValue: number; and: Side; or: Side };
  suppliers: SupplierRow[];
  hiddenSuppliers: number;
  issues: { type: string; table: string | null; entityId: number | null; message: string }[];
}

/** A CSV file that opens in Excel (semicolons and decimal commas, for Indonesian Excel). */
function saveCsv(fileName: string, header: string[], rows: (string | number)[][]) {
  const cell = (v: string | number) => {
    const s = typeof v === "number" ? String(v).replace(".", ",") : v;
    return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [header.join(";"), ...rows.map((r) => r.map(cell).join(";"))];
  const blob = new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = fileName;
  a.click();
}

// The tab chosen last, so coming back from a supplier page lands on the same list.
let lastTab = "in";

export function RunScreen({ role, initialRunId = null }: { role: Role; initialRunId?: number | null }) {
  const mayRun = can(role, "runs.create");
  const [runs, setRuns] = useState<RunListItem[]>([]);
  const [periods, setPeriods] = useState<PeriodItem[]>([]);
  const [periodId, setPeriodId] = useState<string>("");
  const [runId, setRunId] = useState<number | null>(initialRunId);
  const [detail, setDetail] = useState<RunDetail | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState(lastTab);
  const [waiting, setWaiting] = useState<DeliveryLine[] | null>(null);
  const [nonStandard, setNonStandard] = useState<PriceLine[] | null>(null);

  async function loadList(select?: number) {
    const r = await api<{ runs: RunListItem[]; periods: PeriodItem[] }>("/api/runs");
    setRuns(r.runs);
    setPeriods(r.periods);
    setPeriodId((p) => p || String(r.periods.find((x) => x.hasApprovedSettings)?.id ?? ""));
    setRunId((cur) => select ?? (cur !== null && r.runs.some((x) => x.id === cur) ? cur : r.runs[0]?.id ?? null));
  }
  useEffect(() => { loadList().catch((e) => setError(e.message)); }, []);
  useEffect(() => {
    if (runId === null) { setDetail(null); return; }
    // Keep the address in step, so a link or "back" returns to this run.
    if (window.location.hash !== `#/runs/${runId}`) window.history.replaceState(null, "", `#/runs/${runId}`);
    setWaiting(null);
    setNonStandard(null);
    api<RunDetail>(`/api/runs?run=${runId}`).then(setDetail).catch((e) => setError(e.message));
  }, [runId]);
  // The long lists load only when their tab opens.
  useEffect(() => {
    lastTab = tab;
    if (!detail) return;
    if (tab === "waiting" && waiting === null) {
      api<{ lines: DeliveryLine[] }>(`/api/runs?run=${detail.run.id}&lines=not_counted_yet`).then((r) => setWaiting(r.lines)).catch((e) => setError(e.message));
    }
    if (tab === "nonStandard" && nonStandard === null) {
      api<{ lines: PriceLine[] }>(`/api/runs?run=${detail.run.id}&lines=non_standard`).then((r) => setNonStandard(r.lines)).catch((e) => setError(e.message));
    }
  }, [tab, detail, waiting, nonStandard]);

  async function startRun() {
    setBusy(true); setError(""); setNotice("");
    try {
      const r = await api<{ runId: number }>("/api/runs", { method: "POST", body: { action: "create", periodId: Number(periodId) } });
      await loadList(r.runId);
      setNotice("Run finished: scope and the four scores (Delivery, Quality, Responsiveness, Price) are computed. Total and grade follow in the next release.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function setRule(rule: Rule) {
    if (!detail || detail.run.scopeRule === rule) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await api("/api/runs", { method: "POST", body: { action: "setScopeRule", runId: detail.run.id, rule } });
      setDetail(await api<RunDetail>(`/api/runs?run=${detail.run.id}`));
      await loadList(detail.run.id);
      setNotice(`Scope rule set to ${rule}.`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const lists = useMemo(() => {
    const s = detail?.suppliers ?? [];
    return {
      onlyOr: s.filter((x) => x.inOr && !x.inAnd),
      inScope: s.filter((x) => x.inScope),
      out: s.filter((x) => !x.inScope),
      waitingCount: s.reduce((n, x) => n + (x.deliveryWaiting ?? 0), 0),
      nonStandardCount: s.reduce((n, x) => n + (x.priceNonStandard ?? 0), 0),
    };
  }, [detail]);

  const periodChoice = periods.find((p) => String(p.id) === periodId);
  const go = (r: SupplierRow) => { if (detail) window.location.hash = supplierHref(detail.run.id, r.supplierId); };

  return (
    <>
      <PageHeader
        title="Runs and scope"
        description="A run scores one period with its approved settings. Scope decides which suppliers get a score: PO value and receipt lines, combined with AND or OR."
        actions={mayRun && (
          <>
            <Select value={periodId} onValueChange={setPeriodId}>
              <SelectTrigger aria-label="Period to run" className="w-48 bg-card"><SelectValue placeholder="Choose a period" /></SelectTrigger>
              <SelectContent>
                {periods.map((p) => (
                  <SelectItem key={p.id} value={String(p.id)} disabled={!p.hasApprovedSettings}>
                    {p.code}{p.hasApprovedSettings ? "" : " (settings not approved)"}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button size="lg" className="px-4" disabled={busy || !periodChoice?.hasApprovedSettings} onClick={() => void startRun()}><Play /> {busy ? "Running…" : "Run"}</Button>
          </>
        )}
      />
      <Message kind="error">{error}</Message>
      <Message kind="success">{notice}</Message>

      {runs.length === 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>No runs yet</CardTitle>
            <CardDescription>{mayRun ? "Choose a period with approved settings and press Run." : "The evaluator has not run a period yet."}</CardDescription>
          </CardHeader>
        </Card>
      ) : (
        <Card>
          <CardContent className="flex flex-wrap items-center gap-x-8 gap-y-4">
            <Select value={runId === null ? "" : String(runId)} onValueChange={(v) => setRunId(Number(v))}>
              <SelectTrigger aria-label="Run" className="w-64"><SelectValue placeholder="Choose a run" /></SelectTrigger>
              <SelectContent>
                {runs.map((r) => (
                  <SelectItem key={r.id} value={String(r.id)}>{r.period} · version {r.version} · {r.status === "draft" ? "Draft" : r.status === "locked" ? "Locked" : "Submitted"}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            {detail && (
              <>
                <RunStatusPill status={detail.run.status} />
                <div className="text-sm leading-relaxed">
                  <div>Run by <span className="font-medium">{detail.run.createdBy}</span>, {when(detail.run.createdAt)}</div>
                  <div className="text-muted-foreground">
                    Settings #{detail.run.settingSetId}, approved by {detail.run.settings.approvedBy ?? "?"}
                    {detail.run.settings.approvedAt ? `, ${when(detail.run.settings.approvedAt)}` : ""}
                  </div>
                </div>
                <div className="ml-auto flex items-center gap-3">
                  <span className="text-sm text-muted-foreground" id="rule-label">Scope rule</span>
                  <div className="inline-flex rounded-lg border bg-muted p-0.5" role="group" aria-labelledby="rule-label">
                    {(["AND", "OR"] as const).map((r) => (
                      <Button key={r} size="sm" variant={detail.run.scopeRule === r ? "default" : "ghost"} aria-pressed={detail.run.scopeRule === r}
                        disabled={busy || !mayRun || detail.run.status !== "draft"} onClick={() => void setRule(r)} className="w-16">
                        {r}
                      </Button>
                    ))}
                  </div>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      )}

      {detail && (
        <>
          <div className="grid gap-4 lg:grid-cols-2">
            {(["AND", "OR"] as const).map((r) => {
              const side = r === "AND" ? detail.comparison.and : detail.comparison.or;
              const chosen = detail.run.scopeRule === r;
              const s = detail.run.settings.scope;
              const tests = [s.poValue.on && `PO value ≥ ${rp(s.poValue.minIdr)}`, s.grpoLines.on && `receipt lines ≥ ${s.grpoLines.min}`].filter(Boolean);
              return (
                <Card key={r} className={chosen ? "ring-2 ring-primary" : ""} data-rule={r}>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      {r === "AND" ? "AND: both tests" : "OR: either test"}
                      {chosen && <Pill tone="good">Used for this run</Pill>}
                    </CardTitle>
                    <CardDescription>{tests.join(r === "AND" ? " and " : " or ")}</CardDescription>
                  </CardHeader>
                  <CardContent className="grid grid-cols-2 gap-4">
                    <Stat label="Suppliers in scope" value={num(side.suppliers)} />
                    <Stat label="PO value covered" value={side.poValuePct === null ? "–" : `${side.poValuePct.toLocaleString("id-ID")}%`} sub={rp(side.poValue)} />
                  </CardContent>
                </Card>
              );
            })}
          </div>
          <p className="-mt-2 text-sm text-muted-foreground">
            PO value covered is measured against {rp(detail.comparison.totalPoValue)}: IDR POs dated in {detail.run.period}, of suppliers in vendor groups with Score on.
            {detail.hiddenSuppliers > 0 && ` ${detail.hiddenSuppliers} suppliers of groups with Show off are counted but not listed.`}
          </p>

          <ScoreSpread rows={lists.inScope} settings={detail.run.settings} rule={detail.run.scopeRule} />

          <Tabs value={tab} onValueChange={setTab} className="gap-4">
            <TabsList className="h-auto flex-wrap justify-start gap-2 bg-transparent p-0">
              <Chip value="in" label="In scope" count={lists.inScope.length} />
              <Chip value="onlyOr" label="Only OR adds" count={lists.onlyOr.length} />
              <Chip value="out" label="Out of scope" count={lists.out.length} />
              <Chip value="waiting" label="Not counted yet" count={lists.waitingCount} />
              <Chip value="nonStandard" label="Non-standard prices" count={lists.nonStandardCount} tone={lists.nonStandardCount ? "warn" : undefined} />
              <Chip value="issues" label="Data issues" count={detail.issues.length} tone={detail.issues.length ? "warn" : undefined} />
            </TabsList>
            <TabsContent value="in">
              <SupplierTable rows={lists.inScope} detail={detail} onOpen={go} empty="No supplier is in scope under this rule."
                caption={`Suppliers in scope under ${detail.run.scopeRule}. Click a supplier for its page. Colours: good at or above grade B, watch from grade D, poor below grade D.`} />
            </TabsContent>
            <TabsContent value="onlyOr">
              <SupplierTable rows={lists.onlyOr} detail={detail} onOpen={go} empty="OR adds no supplier to AND." caption="Suppliers that pass one test but not both: in scope under OR only." />
            </TabsContent>
            <TabsContent value="out">
              <SupplierTable rows={lists.out} detail={detail} onOpen={go} out empty="Every listed supplier is in scope." caption={`Not scored under ${detail.run.scopeRule}, with the reason.`}
                toolbar={<Button variant="outline" size="sm" className="bg-card" disabled={lists.out.length === 0}
                  onClick={() => saveCsv(`${detail.run.period}_v${detail.run.version}_out_of_scope_${detail.run.scopeRule}.csv`,
                    ["vendor_code", "name", "vendor_group", "po_value_idr", "grpo_lines", "in_scope_and", "in_scope_or", "reason"],
                    lists.out.map((r) => [r.vendorCode, r.name, r.groupName, Math.round(r.poValue), r.grpoLines, r.inAnd ? "yes" : "no", r.inOr ? "yes" : "no", r.reason ?? ""]))}>
                  <Download /> Download for Excel</Button>} />
            </TabsContent>
            <TabsContent value="waiting">
              <Section title="Lines not counted yet" description="PO lines due in the period that do not count for Delivery yet: no GRPO, the PO is not Closed, or there is no due date (SPEC 3.4). Run again after loading new data.">
                {waiting === null ? <Loading /> : <WaitingTable lines={waiting} runId={detail.run.id} />}
              </Section>
            </TabsContent>
            <TabsContent value="nonStandard">
              <Section title="Non-standard price review list"
                description={`PO lines in the period with a unit price more than ${detail.run.settings.price.nonStandardPct}% above or below the item median (item + UoM, all suppliers, the period and the ${detail.run.settings.price.baseLookbackMonths} months before). They are not scored. Flagging a real price change and excluding lines come in the next release.`}>
                {nonStandard === null ? <Loading /> : <NonStandardTable lines={nonStandard} runId={detail.run.id}
                  onDownload={() => saveCsv(`${detail.run.period}_v${detail.run.version}_non_standard_prices.csv`,
                    ["vendor_code", "name", "po_no", "line_no", "po_date", "item_code", "uom", "qty", "unit_price", "item_median", "diff_from_median_pct"],
                    nonStandard.map((l) => [l.vendorCode ?? "", l.name ?? "", l.poNo, l.lineNo, l.poDate, l.itemCode, l.uom, l.qty, l.unitPrice ?? "", l.medianPrice ?? "", l.diffFromMedianPct ?? ""]))} />}
              </Section>
            </TabsContent>
            <TabsContent value="issues">
              <Section title="Data issues" description="Data the run could not use. Fix the source and run again.">
                <DataTable rows={detail.issues} rowKey={(_, i) => i} label="Data issues" empty="No data issues."
                  search={(i) => `${i.type} ${i.message}`} searchPlaceholder="Search issues"
                  columns={[
                    { id: "type", header: "Type", cell: (i) => <Pill tone="warn" icon={<TriangleAlert />}>{i.type.replaceAll("_", " ")}</Pill>, sort: (i) => i.type },
                    { id: "message", header: "What happened", cell: (i) => i.message, wrap: true },
                  ]} />
              </Section>
            </TabsContent>
          </Tabs>
        </>
      )}
    </>
  );
}

function Loading() {
  return <p className="py-6 text-center text-sm text-muted-foreground">Loading…</p>;
}

/** A filter chip with its count, as in the reference screen ("All 6", "Shortlist 0"). */
function Chip({ value, label, count, tone }: { value: string; label: string; count: number; tone?: Tone }) {
  return (
    <TabsTrigger value={value}
      className="h-8 flex-none rounded-full border bg-card px-3 text-sm data-[state=active]:border-primary data-[state=active]:bg-primary data-[state=active]:text-primary-foreground group">
      {label}
      <span className={`nums ml-1 rounded-full px-1.5 text-xs ${tone === "warn" ? "bg-tone-warn-bg text-tone-warn" : "bg-muted text-muted-foreground"} group-data-[state=active]:bg-primary-foreground/20 group-data-[state=active]:text-primary-foreground`}>
        {count.toLocaleString("id-ID")}
      </span>
    </TabsTrigger>
  );
}

function Section({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="space-y-1">
      <div className="text-sm text-muted-foreground">{label}</div>
      <div className="nums text-2xl font-semibold tracking-tight">{value}</div>
      {sub && <div className="nums text-xs text-muted-foreground">{sub}</div>}
    </div>
  );
}

/** How each score spreads over the suppliers in scope: good / watch / poor / n/a, as one stacked bar per score. */
function ScoreSpread({ rows, settings, rule }: { rows: SupplierRow[]; settings: RunSettings; rule: Rule }) {
  if (rows.length === 0) return null;
  const tones: Tone[] = ["good", "warn", "bad", "neutral"];
  return (
    <Card>
      <CardHeader>
        <CardTitle>Scores across the {num(rows.length)} suppliers in scope ({rule})</CardTitle>
        <CardDescription>
          Good at or above grade B ({settings.gradeBands.B ?? 80}), watch from grade D ({settings.gradeBands.D ?? 60}), poor below; n/a has no data yet. Grades themselves come with the total in the next release.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4 md:grid-cols-2">
        {METRICS.map((m) => {
          const counts = Object.fromEntries(tones.map((t) => [t, 0])) as Record<Tone, number>;
          for (const r of rows) counts[scoreTone(r[m.id], settings.gradeBands)]++;
          const scored = rows.map((r) => r[m.id]).filter((v): v is number => v !== null);
          const avg = scored.length ? scored.reduce((a, b) => a + b, 0) / scored.length : null;
          return (
            <div key={m.id} className="space-y-2" data-metric={m.id}>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-sm font-medium">{m.label}</span>
                <span className="nums text-xs text-muted-foreground">average {avg === null ? "n/a" : fmt(avg, 1)}</span>
              </div>
              <div className="flex h-2.5 overflow-hidden rounded-full bg-muted" role="img"
                aria-label={tones.map((t) => `${counts[t]} ${TONE_WORD[t]}`).join(", ")}>
                {tones.map((t) => counts[t] > 0 && (
                  <div key={t} className={TONE_BAR[t]} style={{ width: `${(counts[t] / rows.length) * 100}%` }} title={`${counts[t]} ${TONE_WORD[t]}`} />
                ))}
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                {tones.map((t) => (
                  <span key={t} className="nums inline-flex items-center gap-1.5">
                    <span className={`size-2 rounded-full ${TONE_BAR[t]}`} />{TONE_WORD[t]} {counts[t]}
                  </span>
                ))}
              </div>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}

function SupplierTable({ rows, detail, onOpen, empty, caption, toolbar, out = false }: {
  rows: SupplierRow[]; detail: RunDetail; onOpen: (r: SupplierRow) => void; empty: string; caption: string; toolbar?: ReactNode; out?: boolean;
}) {
  const bands = detail.run.settings.gradeBands;
  const scoreCols: Column<SupplierRow>[] = METRICS.map((m) => ({
    id: m.id, header: m.id === "responsiveness" ? "Resp." : m.label, align: "center" as const, sort: (r: SupplierRow) => r[m.id],
    cell: (r: SupplierRow) => (r.inOr ? <ScorePill value={r[m.id]} bands={bands} reason={r.naReasons?.[m.id]} /> : null),
  }));
  const columns: Column<SupplierRow>[] = [
    {
      id: "supplier", header: "Supplier", sort: (r) => r.name,
      cell: (r) => (
        <a href={supplierHref(detail.run.id, r.supplierId)} className="group flex items-center gap-3">
          <Avatar name={r.name} />
          <span className="min-w-0 leading-tight">
            <span className="block truncate font-medium group-hover:underline">{r.name}</span>
            <span className="block text-xs text-muted-foreground"><span className="font-mono">{r.vendorCode}</span> · {r.groupName}</span>
          </span>
        </a>
      ),
    },
    { id: "po", header: "PO value", align: "right", sort: (r) => r.poValue, cell: (r) => <span className="nums">{rp(r.poValue)}</span> },
    { id: "grpo", header: "Receipt lines", align: "right", sort: (r) => r.grpoLines, cell: (r) => <span className="nums">{num(r.grpoLines)}</span> },
    { id: "scope", header: "Scope", cell: (r) => <ScopePill row={r} rule={detail.run.scopeRule} /> },
    ...(out
      ? [{ id: "reason", header: "Reason", wrap: true, cell: (r: SupplierRow) => <span className="text-muted-foreground">{r.reason ?? ""}</span> }]
      : [...scoreCols, {
        id: "flags", header: "Flags", sort: (r: SupplierRow) => r.priceNonStandard + r.deliveryWaiting,
        cell: (r: SupplierRow) => (
          <div className="flex gap-1">
            {r.priceNonStandard > 0 && <Pill tone="warn" icon={<Flag />} title={`${r.priceNonStandard} non-standard price lines on the review list`} className="nums">{r.priceNonStandard}</Pill>}
            {r.deliveryWaiting > 0 && <Pill tone="neutral" title={`${r.deliveryWaiting} Delivery lines not counted yet`} className="nums">{r.deliveryWaiting} waiting</Pill>}
          </div>
        ),
      }]),
    { id: "open", header: <span className="sr-only">Open</span>, cell: (r) => (
      <Button variant="ghost" size="icon-sm" aria-label={`Open ${r.name}`} onClick={() => onOpen(r)}><ChevronRight /></Button>
    ) },
  ];
  return (
    <Card>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">{caption}</p>
        <DataTable rows={rows} columns={columns} rowKey={(r) => r.supplierId} empty={empty} label={caption} toolbar={toolbar}
          search={(r) => `${r.name} ${r.vendorCode} ${r.groupName}`} searchPlaceholder="Search supplier, code or group" />
      </CardContent>
    </Card>
  );
}

function WaitingTable({ lines, runId }: { lines: DeliveryLine[]; runId: number }) {
  return (
    <DataTable rows={lines} rowKey={(l) => `${l.poNo}-${l.lineNo}`} label="Lines not counted yet" empty="Every line due in the period is counted."
      search={(l) => `${l.vendorCode} ${l.name} ${l.poNo} ${l.itemCode}`} searchPlaceholder="Search supplier, PO or item"
      columns={[
        { id: "supplier", header: "Supplier", sort: (l) => l.name ?? "", cell: (l) => (
          <a className="hover:underline" href={supplierHref(runId, l.supplierId!)}><span className="font-mono text-xs text-muted-foreground">{l.vendorCode}</span> {l.name}</a>
        ) },
        { id: "po", header: "PO / line", sort: (l) => l.poNo, cell: (l) => <span className="font-mono text-xs">{l.poNo}/{l.lineNo}</span> },
        { id: "item", header: "Item", cell: (l) => <span className="font-mono text-xs">{l.itemCode}</span> },
        { id: "due", header: "Due", sort: (l) => l.dueDate, cell: (l) => <span className="nums">{l.dueDate ?? "–"}</span> },
        { id: "result", header: "Result", cell: (l) => <DeliveryResult line={l} /> },
        { id: "reason", header: "Why", wrap: true, cell: (l) => <span className="text-muted-foreground">{l.reason?.replace(/^Not counted yet: /, "") ?? ""}</span> },
      ]} />
  );
}

function NonStandardTable({ lines, runId, onDownload }: { lines: PriceLine[]; runId: number; onDownload: () => void }) {
  return (
    <DataTable rows={lines} rowKey={(l) => `${l.poNo}-${l.lineNo}`} label="Non-standard prices" empty="No non-standard price in this run."
      search={(l) => `${l.vendorCode} ${l.name} ${l.poNo} ${l.itemCode}`} searchPlaceholder="Search supplier, PO or item"
      toolbar={<Button variant="outline" size="sm" className="bg-card" disabled={lines.length === 0} onClick={onDownload}><Download /> Download for Excel</Button>}
      columns={[
        { id: "supplier", header: "Supplier", sort: (l) => l.name ?? "", cell: (l) => (
          <a className="hover:underline" href={supplierHref(runId, l.supplierId!)}><span className="font-mono text-xs text-muted-foreground">{l.vendorCode}</span> {l.name}</a>
        ) },
        { id: "po", header: "PO / line", sort: (l) => l.poNo, cell: (l) => <span className="font-mono text-xs">{l.poNo}/{l.lineNo}</span> },
        { id: "date", header: "PO date", sort: (l) => l.poDate, cell: (l) => <span className="nums">{l.poDate}</span> },
        { id: "item", header: "Item", sort: (l) => l.itemCode, cell: (l) => <><span className="font-mono text-xs">{l.itemCode}</span> <span className="text-muted-foreground">{l.uom}</span></> },
        { id: "qty", header: "Qty", align: "right", sort: (l) => l.qty, cell: (l) => <span className="nums">{fmt(l.qty)}</span> },
        { id: "unit", header: "Unit price", align: "right", sort: (l) => l.unitPrice ?? null, cell: (l) => <span className="nums">{l.unitPrice === undefined ? "–" : fmt(l.unitPrice)}</span> },
        { id: "median", header: "Item median", align: "right", cell: (l) => <span className="nums">{l.medianPrice === undefined ? "–" : fmt(l.medianPrice)}</span> },
        { id: "diff", header: "vs median", align: "right", sort: (l) => Math.abs(l.diffFromMedianPct ?? 0), cell: (l) => (
          <Pill tone="warn" icon={<Flag />} className="nums">{l.diffFromMedianPct === undefined ? "–" : `${l.diffFromMedianPct > 0 ? "+" : ""}${fmt(l.diffFromMedianPct)}%`}</Pill>
        ) },
      ]} />
  );
}
