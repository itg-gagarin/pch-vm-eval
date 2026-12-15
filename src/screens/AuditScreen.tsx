import { Fragment, useEffect, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { api } from "../api";
import { Message, PageHeader, when } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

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

export function AuditScreen() {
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
      <PageHeader
        title="Audit trail"
        description={`${scope === "all" ? "Every change" : "Your own actions"}, newest first. Entries can never be changed or deleted.`}
      />
      <Message kind="error">{error}</Message>
      <Card>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow><TableHead className="w-8" /><TableHead>When</TableHead><TableHead>Who</TableHead><TableHead>Action</TableHead><TableHead>Record</TableHead></TableRow>
            </TableHeader>
            <TableBody>
              {entries.map((e) => (
                <Fragment key={e.id}>
                  <TableRow className="cursor-pointer" onClick={() => setOpen(open === e.id ? null : e.id)}>
                    <TableCell>
                      <Button variant="ghost" size="icon-xs" aria-label={open === e.id ? "Hide before / after" : "Show before / after"}>
                        {open === e.id ? <ChevronDown /> : <ChevronRight />}
                      </Button>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{when(e.at, true)}</TableCell>
                    <TableCell>{e.user}</TableCell>
                    <TableCell><Badge variant="secondary" className="font-mono">{e.action}</Badge></TableCell>
                    <TableCell className="text-muted-foreground">{e.entity} {e.entity_id}</TableCell>
                  </TableRow>
                  {open === e.id && (
                    <TableRow className="bg-muted/50 hover:bg-muted/50">
                      <TableCell colSpan={5}>
                        <div className="grid gap-4 md:grid-cols-2">
                          <Json title="Before" value={e.before} />
                          <Json title="After" value={e.after} />
                        </div>
                      </TableCell>
                    </TableRow>
                  )}
                </Fragment>
              ))}
              {entries.length === 0 && (
                <TableRow><TableCell colSpan={5} className="py-8 text-center text-muted-foreground">No entries yet.</TableCell></TableRow>
              )}
            </TableBody>
          </Table>
          {more && (
            <div className="mt-4 flex justify-center">
              <Button variant="outline" onClick={() => void load(entries[entries.length - 1]?.id)}>Show older</Button>
            </div>
          )}
        </CardContent>
      </Card>
    </>
  );
}
