// "Remove data loaded from files" (user request 22 Dec 2026): once the data sources carry everything,
// the Admin removes what earlier file uploads left. Count first (nothing changes), then type the
// confirmation. Suppliers, vendor groups, holidays and NCFs are not touched (api/_lib/uploads/remove-uploaded.ts).
import { useState } from "react";
import { Trash2 } from "lucide-react";
import { api } from "../api";
import { Message, num } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

const CONFIRM = "REMOVE UPLOADED DATA";
// Same order as the server removes them: data that points to other data first.
const KINDS = [
  { id: "grpo", label: "GRPO receipts" },
  { id: "mrreg", label: "MRReg lines" },
  { id: "p1", label: "Spreadsheet P1 lines" },
  { id: "po", label: "PO lines" },
  { id: "lead_time", label: "Lead times" },
  { id: "item", label: "Items" },
] as const;
type Counts = Record<string, { removed: number; kept: number }>;

export function RemoveUploadedCard() {
  const [picked, setPicked] = useState<string[]>(KINDS.map((k) => k.id));
  const [counts, setCounts] = useState<Counts | null>(null);
  const [done, setDone] = useState(false);
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function run(preview: boolean) {
    setBusy(true); setError("");
    try {
      const r = await api<{ counts: Counts }>("/api/uploads", { method: "POST", body: { action: "removeUploaded", types: picked, preview, confirm: preview ? undefined : confirm } });
      setCounts(r.counts); setDone(!preview); if (!preview) setConfirm("");
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  const toggle = (id: string) => { setCounts(null); setDone(false); setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id])); };
  const total = counts ? Object.values(counts).reduce((s, c) => s + c.removed, 0) : 0;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Trash2 className="size-4 text-muted-foreground" />Remove data loaded from files</CardTitle>
        <CardDescription>
          For when the data sources carry everything: removes the records whose latest load was a file upload. Not touched: suppliers, vendor groups, holidays, NCFs, data from data sources,
          and any file record that data which stays still uses (counted as kept). A record a data source sends unchanged comes back at its next load ("Load all" or the nightly load).
          Runs already made keep their results; run them again to score on the data sources only. Records are hidden, not erased, and the removal is in the audit trail.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <Message kind="error">{error}</Message>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {KINDS.map((k) => (
            <label key={k.id} className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={picked.includes(k.id)} onChange={() => toggle(k.id)} /> {k.label}
            </label>
          ))}
        </div>
        <Button variant="outline" onClick={() => void run(true)} disabled={busy || picked.length === 0}>{busy && !counts ? "Counting…" : "Count what would be removed"}</Button>
        {counts && (
          <>
            <Table>
              <TableHeader><TableRow><TableHead>Data</TableHead><TableHead className="text-right">{done ? "Removed" : "Would be removed"}</TableHead><TableHead className="text-right">Kept (still used)</TableHead></TableRow></TableHeader>
              <TableBody>
                {KINDS.filter((k) => counts[k.id]).map((k) => (
                  <TableRow key={k.id}>
                    <TableCell>{k.label}</TableCell>
                    <TableCell className="text-right tabular-nums">{num(counts[k.id].removed)}</TableCell>
                    <TableCell className="text-right tabular-nums">{num(counts[k.id].kept)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {done
              ? <Message kind="success">Removed {num(total)} records loaded from files. Run "Load all mapped now" on each data source, then run the open periods again.</Message>
              : total === 0
                ? <p className="text-sm text-muted-foreground">Nothing loaded from files is left for these kinds.</p>
                : (
                  <div className="flex flex-wrap items-end gap-2">
                    <label className="flex flex-col gap-1 text-xs text-muted-foreground">Type {CONFIRM} to confirm
                      <Input className="w-64 font-mono text-xs" value={confirm} onChange={(e) => setConfirm(e.target.value)} aria-label="Confirmation" />
                    </label>
                    <Button variant="destructive" onClick={() => void run(false)} disabled={busy || confirm !== CONFIRM}>
                      <Trash2 /> {busy ? "Removing…" : `Remove ${num(total)} records`}
                    </Button>
                  </div>
                )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
