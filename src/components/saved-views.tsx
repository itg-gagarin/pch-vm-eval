// Saved views of a table (user request 17 Dec 2026). A row of chips above the table:
//   Views  [Default] [Local grade A ⋯] [Import timber ⋯]  … [+ Save view]
// Clicking a chip puts the table back exactly as it was saved: search, sort, column filters, rows
// per page and the table's own toolbar filters. The chip that matches what the table shows now is
// highlighted; once the table is changed after opening a view, its chip gets a dot and its menu
// offers "Save changes". Views are personal: each person sees only their own (api/views.ts).
import { useEffect, useMemo, useState } from "react";
import { BookmarkPlus, Ellipsis } from "lucide-react";
import { api } from "../api";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

/** What a view keeps. extra: the table's own toolbar filters (each table decides what is in it). */
export type ViewState = Record<string, unknown>;
interface SavedView { id: number; name: string; state: ViewState }

/** Drops empty parts (no search, no filter, empty lists) so "nothing picked" compares equal however it is written. */
export function cleanState(v: unknown): unknown {
  if (Array.isArray(v)) return v.length ? v.map(cleanState) : undefined;
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v).sort()) {
      const c = cleanState((v as Record<string, unknown>)[k]);
      if (c !== undefined) out[k] = c;
    }
    return Object.keys(out).length ? out : undefined;
  }
  return v === "" || v === null ? undefined : v;
}
const same = (a: unknown, b: unknown) => JSON.stringify(cleanState(a) ?? {}) === JSON.stringify(cleanState(b) ?? {});

export function SavedViews({ screen, current, initial, onApply }: {
  /** Which table, e.g. "pch-report". Views of one table are shared by every screen showing it. */
  screen: string;
  /** What the table shows now. */
  current: ViewState;
  /** The table with nothing picked: the "Default" chip. */
  initial: ViewState;
  onApply: (state: ViewState) => void;
}) {
  const [views, setViews] = useState<SavedView[] | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [naming, setNaming] = useState<{ id: number | null; name: string } | null>(null);
  const [deleting, setDeleting] = useState<SavedView | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ views: SavedView[] }>(`/api/views?screen=${screen}`).then((r) => setViews(r.views)).catch(() => setViews([]));
  }, [screen]);

  const matching = useMemo(() => (views ?? []).find((v) => same(v.state, current))?.id ?? null, [views, current]);
  const isDefault = same(current, initial);
  // The view opened last, if the table no longer matches it: shown with a dot.
  const changed = selected !== null && matching !== selected ? selected : null;

  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setError("");
    try { await fn(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const saveName = () => naming && run(async () => {
    if (naming.id === null) {
      const r = await api<{ view: SavedView }>("/api/views", { method: "POST", body: { screen, name: naming.name, state: current } });
      setViews((v) => [...(v ?? []), r.view]);
      setSelected(r.view.id);
    } else {
      const r = await api<{ view: SavedView }>("/api/views", { method: "POST", body: { id: naming.id, name: naming.name } });
      setViews((v) => (v ?? []).map((x) => (x.id === r.view.id ? r.view : x)));
    }
    setNaming(null);
  });
  const saveChanges = (v: SavedView) => run(async () => {
    const r = await api<{ view: SavedView }>("/api/views", { method: "POST", body: { id: v.id, state: current } });
    setViews((all) => (all ?? []).map((x) => (x.id === r.view.id ? r.view : x)));
    setSelected(v.id);
  });
  const remove = (v: SavedView) => run(async () => {
    await api(`/api/views?id=${v.id}`, { method: "DELETE" });
    setViews((all) => (all ?? []).filter((x) => x.id !== v.id));
    if (selected === v.id) setSelected(null);
    setDeleting(null);
  });

  const chip = "inline-flex h-7 items-center rounded-full border text-xs transition-colors";
  const on = "border-primary bg-primary/10 text-primary";
  return (
    <div className="flex flex-wrap items-center gap-1.5" aria-label="Saved views">
      <span className="mr-1 text-xs font-medium text-muted-foreground">Views</span>
      <button type="button" onClick={() => { onApply(initial); setSelected(null); }}
        className={cn(chip, "px-3 hover:bg-muted", isDefault ? on : "bg-card")} aria-pressed={isDefault}>Default</button>
      {(views ?? []).map((v) => {
        const active = matching === v.id;
        return (
          <span key={v.id} className={cn(chip, active ? on : "bg-card")}>
            <button type="button" onClick={() => { onApply(v.state); setSelected(v.id); }} aria-pressed={active}
              className="flex h-full max-w-48 items-center gap-1.5 rounded-l-full pr-1 pl-3 hover:bg-muted/60" title={v.name}>
              <span className="truncate">{v.name}</span>
              {changed === v.id && <span className="size-1.5 shrink-0 rounded-full bg-amber-500" title="Changed since you opened this view" />}
            </button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" aria-label={`More for the view ${v.name}`} className="flex h-full items-center rounded-r-full pr-2 pl-1 text-muted-foreground hover:bg-muted/60 hover:text-foreground">
                  <Ellipsis className="size-3.5" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-56">
                <DropdownMenuItem disabled={busy || same(v.state, current)} onSelect={() => saveChanges(v)}>Save the table as it is now</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setNaming({ id: v.id, name: v.name })}>Rename</DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(v)}>Delete</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </span>
        );
      })}
      <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setNaming({ id: null, name: "" })} disabled={views === null}>
        <BookmarkPlus /> Save view
      </Button>
      {error && !naming && !deleting && <span className="text-xs text-destructive" role="alert">{error}</span>}

      <Dialog open={naming !== null} onOpenChange={(o) => { if (!o) { setNaming(null); setError(""); } }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{naming?.id === null ? "Save this view" : "Rename the view"}</DialogTitle>
            <DialogDescription>
              {naming?.id === null
                ? "Keeps the search, sort, filters and rows per page as they are now. Only you see your views."
                : "Only the name changes; the filters stay as saved."}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => { e.preventDefault(); void saveName(); }} className="space-y-2">
            <Input autoFocus value={naming?.name ?? ""} maxLength={60} placeholder="For example: Local, grade C and below" aria-label="View name"
              onChange={(e) => setNaming((n) => (n ? { ...n, name: e.target.value } : n))} />
            {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setNaming(null)}>Cancel</Button>
              <Button type="submit" disabled={busy || !naming?.name.trim()}>Save</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={deleting !== null} onOpenChange={(o) => { if (!o) { setDeleting(null); setError(""); } }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete the view "{deleting?.name}"?</DialogTitle>
            <DialogDescription>Only the saved view goes; the table and its data stay as they are.</DialogDescription>
          </DialogHeader>
          {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleting(null)}>Cancel</Button>
            <Button variant="destructive" disabled={busy} onClick={() => deleting && remove(deleting)}>Delete view</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
