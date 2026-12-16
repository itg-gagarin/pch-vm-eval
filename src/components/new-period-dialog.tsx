// New period (user request 16 Dec 2026: "where can we do new period"): lives on Runs and review.
// A period only holds runs; the settings are general, so nothing else has to be set up.
import { useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";

/** The half-year after the latest one, e.g. 2026-H1 → 2026-H2 → 2027-H1. */
export function nextPeriodCode(codes: string[]): string {
  const latest = [...codes].sort().at(-1);
  if (!latest) {
    const now = new Date();
    return `${now.getFullYear()}-H${now.getMonth() < 6 ? 1 : 2}`;
  }
  const [y, h] = [Number(latest.slice(0, 4)), latest.slice(-1)];
  return h === "1" ? `${y}-H2` : `${y + 1}-H1`;
}

export function NewPeriodDialog({ initial, busy, error, onClose, onCreate }: {
  initial: string; busy: boolean; error?: string; onClose: () => void; onCreate: (code: string, trial: boolean) => void;
}) {
  const [code, setCode] = useState(initial);
  const [trial, setTrial] = useState(false);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New period</DialogTitle>
          <DialogDescription>
            A half-year to score. Runs of it use the general settings as they are when the run starts.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="np-code">Period</Label>
            <Input id="np-code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="2027-H1" />
            <p className="text-xs text-muted-foreground">Year, then H1 (Jan-Jun) or H2 (Jul-Dec).</p>
          </div>
          <div className="flex items-center gap-2">
            <Switch id="np-trial" checked={trial} onCheckedChange={setTrial} />
            <Label htmlFor="np-trial">Trial round (grade E gets an improvement letter only)</Label>
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={busy || !code.trim()} onClick={() => onCreate(code.trim(), trial)}><Plus /> Create</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
