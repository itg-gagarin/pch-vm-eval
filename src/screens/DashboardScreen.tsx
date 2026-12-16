// Dashboard (Home; user request 15 Dec 2026): the latest run this role may see, summed up.
// Evaluator, Div. Head and Admin see the newest run in any state; buyers and management the newest
// approved-and-locked run (SPEC section 1). Bars are plain CSS, so this page loads no chart library.
import { useEffect, useState } from "react";
import { ArrowRight, ArrowDownRight, ArrowUpRight, Flag, Gauge, ListChecks, Scale, Users } from "lucide-react";
import type { ReactNode } from "react";
import { api } from "../api";
import { APPROVAL_FLOW, ROLE_LABELS, can } from "../../api/_lib/permissions";
import type { User } from "../App";
import { canOpen } from "../screens";
import { Message, PageHeader, num, when } from "@/components/page";
import { DataTable } from "@/components/data-table";
import { GRADE_TONE, GradePill, ScorePill, TONE_BAR, scoreTone, type GradeBands } from "@/components/status";
import { StepBar, type ReviewCounts, type RunStatus } from "@/components/workflow";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Avatar, RunStatusPill, fmt, rp, supplierHref } from "./runs/shared";

interface Ranked { supplierId: number; vendorCode: string; name: string; groupName: string; poValue: number; total: number; grade: string; action: string | null; delivery: number | null; price: number | null }
interface Dash {
  run: { id: number; period: string; version: number; status: RunStatus; scopeRule: string; createdAt: string; lockedAt: string | null; gradeBands: GradeBands } | null;
  suppliers: number; inScope: number; graded: number; avgTotal: number | null;
  metrics: Record<"delivery" | "quality" | "price" | "responsiveness", number | null>;
  grades: Record<string, number>; poCovered: number; poCoveredPct: number | null; openFlags: number; exclusions: number;
  byGroup: { code: string; name: string; suppliers: number; avgTotal: number | null }[];
  worst: Ranked[]; best: Ranked[];
  previous: { run: { period: string; version: number }; avgTotal: number | null; grades: Record<string, number>; inScope: number } | null;
  review?: ReviewCounts | null;
}

const METRIC_LABEL = { delivery: "Delivery", quality: "Quality", price: "Price", responsiveness: "Responsiveness" } as const;

export function DashboardScreen({ user }: { user: User }) {
  const [d, setD] = useState<Dash | null>(null);
  const [review, setReview] = useState<ReviewCounts | null>(null);
  const [error, setError] = useState("");
  const openRuns = canOpen(user.role, "runs");
  useEffect(() => {
    api<Dash>("/api/runs?dashboard=1").then((x) => {
      setD(x);
      if (openRuns) setReview(x.review ?? null);
    }).catch((e) => setError(e.message));
  }, [openRuns]);

  const header = <PageHeader title="Dashboard" description={`Signed in as ${user.name} · ${ROLE_LABELS[user.role]}`} />;
  if (error) return <>{header}<Message kind="error">{error}</Message></>;
  if (!d) return <>{header}<p className="py-10 text-center text-sm text-muted-foreground">Loading…</p></>;
  if (!d.run) {
    return (
      <>
        {header}
        <Card>
          <CardHeader>
            <CardTitle>No results yet</CardTitle>
            <CardDescription>
              {can(user.role, "runs.read_all") || !APPROVAL_FLOW ? "No run has been made yet. The evaluator loads data (Master data), checks the settings, and runs a period (Runs and review)." : "No run has been approved and locked yet. Results appear here once the Div. Head approves one."}
            </CardDescription>
          </CardHeader>
          {openRuns && APPROVAL_FLOW && <CardContent><StepBar status={null} review={null} role={user.role} /></CardContent>}
        </Card>
      </>
    );
  }

  const run = d.run;
  const bands = run.gradeBands;
  const change = d.previous && d.avgTotal !== null && d.previous.avgTotal !== null ? Math.round((d.avgTotal - d.previous.avgTotal) * 10) / 10 : null;
  const link = (id: number) => (openRuns ? supplierHref(run.id, id) : undefined);

  return (
    <>
      <PageHeader title="Dashboard"
        description={<>Results of <span className="font-medium text-foreground">{run.period} · version {run.version}</span> ({run.scopeRule}), {run.status === "locked" && run.lockedAt ? `locked ${when(run.lockedAt)}` : `run ${when(run.createdAt)}`}</>}
        actions={<>
          <RunStatusPill status={run.status} />
          {openRuns && <Button asChild><a href={`#/runs/${run.id}`}>Open the run <ArrowRight /></a></Button>}
        </>} />

      {openRuns && APPROVAL_FLOW && (
        <Card><CardContent><StepBar status={run.status} review={review} role={user.role} /></CardContent></Card>
      )}

      {/* Key figures */}
      <div className="grid grid-cols-2 gap-3 md:gap-4 xl:grid-cols-4">
        <Kpi icon={<Users />} label="Suppliers in scope" value={num(d.inScope)} sub={`of ${num(d.suppliers)} suppliers with POs · ${num(d.graded)} graded`} />
        <Kpi icon={<Gauge />} label="Average total" value={d.avgTotal === null ? "n/a" : fmt(d.avgTotal, 1)}
          tone={d.avgTotal === null ? undefined : TONE_BAR[scoreTone(d.avgTotal, bands)]}
          sub={change === null ? "No earlier period to compare" : <span className="inline-flex items-center gap-1">{change >= 0 ? <ArrowUpRight className="size-3.5 text-tone-good" /> : <ArrowDownRight className="size-3.5 text-tone-bad" />}{change >= 0 ? "+" : ""}{fmt(change, 1)} vs {d.previous!.run.period}</span>} />
        <Kpi icon={<Scale />} label="PO value covered" value={d.poCoveredPct === null ? "–" : `${fmt(d.poCoveredPct, 1)}%`} sub={rp(d.poCovered)} />
        <Kpi icon={<Flag />} label="Review" value={`${num(d.openFlags)} open flags`} sub={`${num(d.exclusions)} lines excluded with a reason`} />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        {/* Grade distribution */}
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Grades</CardTitle>
            <CardDescription>Suppliers in scope by grade. A from {bands.A}, B from {bands.B}, C from {bands.C}, D from {bands.D}, E below.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex h-3 overflow-hidden rounded-full bg-muted">
              {["A", "B", "C", "D", "E"].map((g) => d.grades[g] ? (
                <div key={g} className={TONE_BAR[GRADE_TONE[g]!]} style={{ width: `${(d.grades[g]! / Math.max(1, d.graded)) * 100}%`, opacity: g === "A" || g === "D" ? 0.75 : 1 }} title={`${d.grades[g]} grade ${g}`} />
              ) : null)}
            </div>
            <div className="grid grid-cols-5 gap-2">
              {["A", "B", "C", "D", "E"].map((g) => (
                <div key={g} className="rounded-lg border bg-card p-3 text-center" data-grade={g}>
                  <GradePill grade={g} />
                  <div className="nums mt-2 text-2xl font-semibold">{d.grades[g] ?? 0}</div>
                  {d.previous && <div className="nums text-xs text-muted-foreground">{d.previous.grades[g] ?? 0} in {d.previous.run.period}</div>}
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        {/* Average per score */}
        <Card>
          <CardHeader>
            <CardTitle>Average per score</CardTitle>
            <CardDescription>Over the suppliers in scope with data.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {(Object.keys(METRIC_LABEL) as (keyof typeof METRIC_LABEL)[]).map((m) => {
              const v = d.metrics[m];
              return (
                <div key={m} className="space-y-1.5">
                  <div className="flex items-baseline justify-between text-sm">
                    <span>{METRIC_LABEL[m]}</span>
                    <span className="nums font-medium">{v === null ? "n/a" : fmt(v, 1)}</span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-muted">
                    {v !== null && <div className={`h-full rounded-full ${TONE_BAR[scoreTone(v, bands)]}`} style={{ width: `${Math.max(2, v)}%` }} />}
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <RankCard title="Lowest totals" description="Start the review here: the suppliers most at risk." rows={d.worst} bands={bands} link={link} />
        <RankCard title="Highest totals" description="Suppliers to keep and develop." rows={d.best} bands={bands} link={link} />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>By vendor group</CardTitle>
          <CardDescription>Suppliers in scope and their average total.</CardDescription>
        </CardHeader>
        <CardContent>
          <DataTable rows={d.byGroup} rowKey={(g) => g.code} label="By vendor group" empty="No supplier in scope." pageSize={10}
            columns={[
              { id: "name", header: "Vendor group", sort: (g) => g.name, cell: (g) => g.name },
              { id: "n", header: "Suppliers in scope", align: "right", sort: (g) => g.suppliers, cell: (g) => <span className="nums">{g.suppliers}</span> },
              { id: "avg", header: "Average total", align: "right", sort: (g) => g.avgTotal, cell: (g) => <ScorePill value={g.avgTotal} bands={bands} /> },
            ]} />
        </CardContent>
      </Card>
      {!openRuns && APPROVAL_FLOW && <p className="flex items-center gap-2 text-sm text-muted-foreground"><ListChecks className="size-4" /> Your role reads approved results only; the review itself happens in Runs and review.</p>}
    </>
  );
}

function Kpi({ icon, label, value, sub, tone }: { icon: ReactNode; label: string; value: string; sub: ReactNode; tone?: string }) {
  return (
    <Card>
      <CardContent className="flex flex-col gap-2">
        <div className="flex items-center justify-between text-sm text-muted-foreground"><span>{label}</span><span className="[&_svg]:size-4">{icon}</span></div>
        <div className="flex items-center gap-2">
          {tone && <span className={`size-2.5 rounded-full ${tone}`} />}
          <span className="nums text-2xl font-semibold tracking-tight md:text-3xl">{value}</span>
        </div>
        <div className="text-xs text-muted-foreground">{sub}</div>
      </CardContent>
    </Card>
  );
}

function RankCard({ title, description, rows, bands, link }: { title: string; description: string; rows: Ranked[]; bands: GradeBands; link: (id: number) => string | undefined }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? <p className="text-sm text-muted-foreground">No graded supplier yet.</p> : (
          <ul className="divide-y">
            {rows.map((r) => {
              const href = link(r.supplierId);
              const body = (
                <>
                  <Avatar name={r.name} />
                  <span className="min-w-0 flex-1 leading-tight">
                    <span className="block truncate text-sm font-medium">{r.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">{r.groupName} · {r.action ?? ""}</span>
                  </span>
                  <ScorePill value={r.total} bands={bands} />
                  <GradePill grade={r.grade} />
                </>
              );
              return (
                <li key={r.supplierId}>
                  {href ? <a href={href} className="flex items-center gap-3 rounded-md px-1 py-2 hover:bg-row-hover">{body}</a> : <div className="flex items-center gap-3 px-1 py-2">{body}</div>}
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
