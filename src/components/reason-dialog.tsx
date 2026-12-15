// A small dialog that asks for a written reason or note before an action (SPEC 3.9, 3.10: every
// exclusion has a reason, every cleared flag has a note).
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

export function ReasonDialog({ open, onOpenChange, title, description, label, confirm, onConfirm, children, optional = false }: {
  open: boolean; onOpenChange: (v: boolean) => void; title: string; description?: ReactNode; label: string; confirm: string;
  onConfirm: (text: string) => Promise<void>; children?: ReactNode; optional?: boolean;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const close = (v: boolean) => { if (!v) { setText(""); setError(""); } onOpenChange(v); };
  async function go() {
    setBusy(true); setError("");
    try { await onConfirm(text.trim()); close(false); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        {children}
        <div className="space-y-2">
          <Label htmlFor="reason-text">{label}</Label>
          <Textarea id="reason-text" value={text} onChange={(e) => setText(e.target.value)} rows={3} autoFocus />
          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => close(false)}>Cancel</Button>
          <Button onClick={() => void go()} disabled={busy || (!optional && !text.trim())}>{busy ? "Saving…" : confirm}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
