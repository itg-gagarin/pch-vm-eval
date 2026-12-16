import { useEffect, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { api } from "../api";
import { Message, PageHeader, when } from "@/components/page";
import { DataTable } from "@/components/data-table";
import { Pill } from "@/components/status";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

interface Entry {
  id: string;
  at: string;
  user: string;
  action: string;
  entity: string;
  entity_id: string | null;
  before: unknown;
  after: unknown;
}

const PAGE = 50;

function Json({ title, value }: { title: string; value: unknown }) {
  return (
    <div className="min-w-0 space-y-1">
      <div className="text-xs font-medium text-muted-foreground uppercase">{title}</div>
      <pre className="overflow-x-auto rounded-md border bg-background p-3 font-mono text-xs whitespace-pre-wrap">
        {value ? JSON.stringify(value, null, 2) : "(nothing)"}
      </pre>
    </div>
  );
}

export function AuditScreen({ embedded = false }: { embedded?: boolean }) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [scope, setScope] = useState<"all" | "own">("all");
  const [more, setMore] = useState(false);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<string | null>(null);

  const load = async (before?: string) => {
    try {
      const r = await api<{ entries: Entry[]; scope: "all" | "own" }>(`/api/audit?limit=${PAGE}${before ? `&before=${before}` : ""}`);
      setEntries((prev) => (before ? [...prev, ...r.entries] : r.entries));
      setScope(r.scope);
      setMore(r.entries.length === PAGE);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  useEffect(() => { void load(); }, []);

  return (
    <>
      {embedded
        ? <p className="text-sm text-muted-foreground">{scope === "all" ? "Every change" : "Your own actions"}, newest first. Entries can never be changed or deleted.</p>
        : <PageHeader title="Audit trail" description={`${scope === "all" ? "Every change" : "Your own actions"}, newest first. Entries can never be changed or deleted.`} />}
      <Message kind="error">{error}</Message>
      <Card>
        <CardContent>
          <DataTable dense rows={entries} rowKey={(e) => e.id} label="Audit trail" empty="No entries yet." pageSize={20}
            search={(e) => `${e.user} ${e.action} ${e.entity} ${e.entity_id ?? ""}`} searchPlaceholder="Search who, action or record"
            toolbar={more && <Button variant="outline" size="sm" className="bg-card" onClick={() => void load(entries[entries.length - 1]?.id)}>Load older entries</Button>}
            onRowClick={(e) => setOpen(open === e.id ? null : e.id)}
            expand={(e) => open === e.id ? (
              <div className="grid gap-4 md:grid-cols-2">
                <Json title="Before" value={e.before} />
                <Json title="After" value={e.after} />
              </div>
            ) : null}
            columns={[
              { id: "open", header: <span className="sr-only">Details</span>, className: "w-8", cell: (e) => (
                <Button variant="ghost" size="icon-xs" aria-label={open === e.id ? "Hide before / after" : "Show before / after"}>
                  {open === e.id ? <ChevronDown /> : <ChevronRight />}
                </Button>
              ) },
              { id: "at", header: "When · who", sort: (e) => e.at, filter: (e) => e.user, filterLabel: "Who", cell: (e) => (
                <span className="leading-tight"><span className="nums block">{when(e.at, true)}</span><span className="block max-w-52 truncate text-xs text-muted-foreground" title={e.user}>{e.user}</span></span>
              ) },
              { id: "action", header: "Action", sort: (e) => e.action, cell: (e) => <Pill tone="neutral" className="font-mono">{e.action}</Pill> },
              { id: "record", header: "Record", filter: (e) => e.entity, filterLabel: "Record type", cell: (e) => <span className="text-muted-foreground">{e.entity} <span className="font-mono">{e.entity_id}</span></span> },
            ]} />
        </CardContent>
      </Card>
    </>
  );
}
