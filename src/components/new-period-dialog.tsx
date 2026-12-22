// New period (user request 16 Dec 2026: "where can we do new period"): lives on Runs and review.
// A period only holds runs; the settings are general, so nothing else has to be set up.
import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";

/** The half-year after the latest one, e.g. 2026-H1 → 2026-H2 → 2027-H1. */
/** 1 Jul – 31 Dec 2026 */
export function dateRange(start: string, end: string): string {
  const f = (d: string, year: boolean) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}) });
  return `${f(start, start.slice(0, 4) !== end.slice(0, 4))} – ${f(end, true)}`;
}

export function nextPeriodCode(codes: string[]): string {
  const latest = codes.filter((c) => /^\d{4}-H[12]$/.test(c)).sort().at(-1);
  if (!latest) {
    const now = new Date();
    return `${now.getFullYear()}-H${now.getMonth() < 6 ? 1 : 2}`;
  }
  const [y, h] = [Number(latest.slice(0, 4)), latest.slice(-1)];
  return h === "1" ? `${y}-H2` : `${y + 1}-H1`;
}

/** The dates of a half-year name (2027-H1 → 1 Jan to 30 Jun 2027), or null for any other name. */
export function halfYearDates(code: string): { start: string; end: string } | null {
  const m = /^(\d{4})-H([12])$/i.exec(code.trim());
  if (!m) return null;
  return m[2] === "1" ? { start: `${m[1]}-01-01`, end: `${m[1]}-06-30` } : { start: `${m[1]}-07-01`, end: `${m[1]}-12-31` };
}

/**
 * New period (user request 16 Dec 2026: "how can we select the date range when starting a period").
 * Any first and last day; a half-year is a quick choice. The scope limits (Settings) stay the same
 * whatever the length, so a short period puts fewer suppliers in scope.
 */
export function NewPeriodDialog({ initial, busy, error, onClose, onCreate }: {
  initial: string; busy: boolean; error?: string; onClose: () => void;
  onCreate: (code: string, startDate: string, endDate: string, trial: boolean) => void;
}) {
  const first = halfYearDates(initial);
  const [code, setCode] = useState(initial);
  const [start, setStart] = useState(first?.start ?? "");
  const [end, setEnd] = useState(first?.end ?? "");
  const [trial, setTrial] = useState(false);
  // Typing a half-year name fills its dates; the dates can still be changed by hand.
  const rename = (v: string) => {
    setCode(v);
    const d = halfYearDates(v);
    if (d) { setStart(d.start); setEnd(d.end); }
  };
  const days = start && end ? Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000) + 1 : 0;
  const year = Number((start || initial).slice(0, 4)) || new Date().getFullYear();
  const quick: [string, string, string][] = [
    [`${year}-H1`, `${year}-01-01`, `${year}-06-30`], [`${year}-H2`, `${year}-07-01`, `${year}-12-31`],
    [`${year} full year`, `${year}-01-01`, `${year}-12-31`],
  ];
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New period</DialogTitle>
          <DialogDescription>
            The dates decide which data a run counts: POs dated, receipts received and NCFs sent between the first and the last day.
            Runs use the general settings as they are when the run starts.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="flex flex-wrap gap-1.5">
            {quick.map(([c, s, e]) => (
              <Button key={c} type="button" size="sm" variant={start === s && end === e ? "default" : "outline"}
                onClick={() => { setCode(c); setStart(s); setEnd(e); }}>{c}</Button>
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="np-start">First day</Label>
              <Input id="np-start" type="date" value={start} onChange={(e) => setStart(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="np-end">Last day</Label>
              <Input id="np-end" type="date" value={end} min={start || undefined} onChange={(e) => setEnd(e.target.value)} />
            </div>
          </div>
          {days > 0 && days < 170 && (
            <p className="text-xs text-tone-warn">{days} days. The scope limits in Settings (PO value, receipt lines) are the same for any length, so fewer suppliers reach them in a short period.</p>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="np-code">Name</Label>
            <Input id="np-code" value={code} onChange={(e) => rename(e.target.value)} placeholder="2027-H1" maxLength={40} />
            <p className="text-xs text-muted-foreground">Shown in every list and report, for example 2027-H1 or 2027 Q1.</p>
          </div>
          <div className="flex items-center gap-2">
            <Switch id="np-trial" checked={trial} onCheckedChange={setTrial} />
            <Label htmlFor="np-trial">Trial round (grade E gets an improvement letter only)</Label>
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={busy || !code.trim() || !start || !end || end < start} onClick={() => onCreate(code.trim(), start, end, trial)}><Plus /> Create</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Delete a period (user request 16 Dec 2026), Admin only. Says what goes with it, and asks for the
 * period code to be typed, so a period is never deleted by a slip of the mouse.
 */
export function DeletePeriodDialog({ code, runs, busy, error, onClose, onDelete }: {
  code: string; runs: number; busy: boolean; error?: string; onClose: () => void; onDelete: (confirm: string) => void;
}) {
  const [typed, setTyped] = useState("");
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete period {code}</DialogTitle>
          <DialogDescription>
            {runs === 0
              ? "The period has no run. It leaves the period list."
              : `The period and its ${runs === 1 ? "run" : `${runs} runs`} leave every list, report and the Dashboard. Nothing is erased: the audit trail records what was removed.`}
            {" "}A period with a final run cannot be deleted: void that run first.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="dp-code">Type {code} to confirm</Label>
          <Input id="dp-code" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={code} autoComplete="off" />
          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button variant="destructive" disabled={busy || typed.trim().toUpperCase() !== code.toUpperCase()} onClick={() => onDelete(typed.trim())}><Trash2 /> Delete period</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
