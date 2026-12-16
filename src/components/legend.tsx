// "What do these mean?" (user request 16 Dec 2026: "explanation of flag?? not understand").
// A fold-out key under a table: each badge the table can show, with one or two plain sentences.
import { useState, type ReactNode } from "react";
import { ChevronRight, CircleHelp } from "lucide-react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";

export interface LegendItem { term: ReactNode; text: ReactNode }

export function Legend({ title = "What do these mean?", items, defaultOpen = false, remember }: {
  title?: string; items: LegendItem[]; defaultOpen?: boolean;
  /** Remember open / closed in this browser under this name (so a box closed once stays closed). */
  remember?: string;
}) {
  const key = remember ? `legend:${remember}` : null;
  const [open, setOpen] = useState(() => {
    const saved = key ? window.localStorage.getItem(key) : null;
    return saved === null ? defaultOpen : saved === "open";
  });
  const change = (v: boolean) => { setOpen(v); if (key) window.localStorage.setItem(key, v ? "open" : "closed"); };
  return (
    <Collapsible open={open} onOpenChange={change} className="rounded-lg border bg-muted/30 text-sm print:hidden">
      <CollapsibleTrigger className="group flex w-full items-center gap-2 px-3 py-2 text-left font-medium hover:bg-muted/60">
        <CircleHelp className="size-4 text-muted-foreground" />
        {title}
        <ChevronRight className="ml-auto size-4 text-muted-foreground transition-transform group-data-[state=open]:rotate-90" />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <dl className="grid gap-x-4 gap-y-2.5 border-t px-3 py-3 sm:grid-cols-[minmax(9rem,max-content)_1fr]">
          {items.map((it, i) => (
            <div key={i} className="contents">
              <dt className="flex items-start">{it.term}</dt>
              <dd className="text-muted-foreground">{it.text}</dd>
            </div>
          ))}
        </dl>
      </CollapsibleContent>
    </Collapsible>
  );
}
