import { Fragment, useEffect, useState } from "react";
import { api } from "../api";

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

function when(iso: string): string {
  // Indonesian date format, Jakarta time (SPEC 3.13).
  return new Date(iso).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", dateStyle: "medium", timeStyle: "medium" });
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
    <section>
      <h2>Audit trail</h2>
      <p className="muted">{scope === "all" ? "Every change, newest first." : "Your own actions, newest first."} Entries can never be changed or deleted.</p>
      {error && <p className="bad">{error}</p>}
      <table>
        <thead><tr><th>When</th><th>Who</th><th>Action</th><th>Record</th><th></th></tr></thead>
        <tbody>
          {entries.map((e) => (
            <Fragment key={e.id}>
              <tr>
                <td>{when(e.at)}</td>
                <td>{e.user}</td>
                <td>{e.action}</td>
                <td>{e.entity} {e.entity_id}</td>
                <td><button className="link" onClick={() => setOpen(open === e.id ? null : e.id)}>{open === e.id ? "Hide" : "Before / after"}</button></td>
              </tr>
              {open === e.id && (
                <tr className="detail">
                  <td colSpan={5}>
                    <div className="diff">
                      <div><strong>Before</strong><pre>{e.before ? JSON.stringify(e.before, null, 2) : "(nothing)"}</pre></div>
                      <div><strong>After</strong><pre>{e.after ? JSON.stringify(e.after, null, 2) : "(nothing)"}</pre></div>
                    </div>
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
        </tbody>
      </table>
      {more && <button onClick={() => load(entries[entries.length - 1]?.id)}>Show older</button>}
    </section>
  );
}
