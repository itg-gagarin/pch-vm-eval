// API keys (user request 16 Dec 2026: "where can I set up the API key for the data to come in").
// Written from this app's side (second round, 16 Dec): the app RECEIVES data. Admin makes a key for
// each system that delivers data into it (the NCF platform, n8n, an SAP export job).
// The key is shown once, right after it is made: the app keeps only a fingerprint (hash) of it, so
// nobody can read it back later. A lost key is revoked and a new one made.
import { useEffect, useState } from "react";
import { ArrowDownToLine, Check, Copy, KeyRound, Plus, TriangleAlert } from "lucide-react";
import { api } from "../api";
import { Message, when } from "@/components/page";
import { DataTable } from "@/components/data-table";
import { Pill } from "@/components/status";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface ApiKey { id: number; name: string; prefix: string; madeBy: string; createdAt: string; lastUsedAt: string | null; revokedAt: string | null; revokedBy: string | null }

export function ApiKeysPanel() {
  const [keys, setKeys] = useState<ApiKey[] | null>(null);
  const [name, setName] = useState("");
  const [fresh, setFresh] = useState<{ name: string; key: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = () => api<{ keys: ApiKey[] }>("/api/keys").then((r) => setKeys(r.keys)).catch((e) => setError(e.message));
  useEffect(() => { void load(); }, []);

  async function create() {
    setBusy(true); setError(""); setNotice(""); setCopied(false);
    try {
      const r = await api<{ key: string; apiKey: ApiKey }>("/api/keys", { method: "POST", body: { action: "create", name } });
      setFresh({ name: r.apiKey.name, key: r.key });
      setName("");
      await load();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  async function revoke(k: ApiKey) {
    if (!confirm(`Revoke the key "${k.name}"? The app stops accepting data from it at once.`)) return;
    setError(""); setNotice("");
    try {
      await api("/api/keys", { method: "POST", body: { action: "revoke", id: k.id } });
      setNotice(`Key "${k.name}" revoked.`);
      await load();
    } catch (e) { setError((e as Error).message); }
  }
  async function copy() {
    if (!fresh) return;
    try { await navigator.clipboard.writeText(fresh.key); setCopied(true); } catch { setError("Copy did not work here: select the key and copy it by hand."); }
  }

  const origin = window.location.origin;
  return (
    <div className="space-y-4">
      {/* What this page is for, from the app's side: data comes in here. */}
      <Alert>
        <ArrowDownToLine />
        <AlertTitle>This app receives data through these keys</AlertTitle>
        <AlertDescription>
          <p>Other systems (the NCF platform, an SAP export job, n8n) deliver their data into this app. Each of them gets its own key from here.
            A key only lets data <span className="font-medium">in</span>: it cannot read scores, reports or anything else out of the app. Nothing is ever written to SAP.</p>
          <p className="mt-1">While the site is behind Vercel sign-in, outside systems cannot reach it yet; they can once the company login replaces it (SPEC Q-02). Until then data comes in through Upload and preview, or by fetching it under Data sources above.</p>
        </AlertDescription>
      </Alert>
      <Message kind="error">{error}</Message>
      <Message kind="success">{notice}</Message>
      {fresh && (
        <Alert className="border-tone-warn-border bg-tone-warn-bg text-tone-warn">
          <TriangleAlert className="text-tone-warn" />
          <AlertTitle>Copy the key for "{fresh.name}" now: it is shown only once</AlertTitle>
          <AlertDescription className="space-y-2 text-tone-warn">
            <div className="flex flex-wrap items-center gap-2">
              <code className="rounded border bg-card px-2 py-1 font-mono text-xs break-all text-foreground" data-testid="new-key">{fresh.key}</code>
              <Button size="sm" variant="outline" className="bg-card" onClick={() => void copy()}>{copied ? <Check /> : <Copy />} {copied ? "Copied" : "Copy"}</Button>
            </div>
            <p>Put it straight into the other system's secret settings (for example the GitHub secret of the NCF sync job). Do not paste it in chat, e-mail or a file. If it is lost, revoke it and make a new one.</p>
            <Button size="sm" variant="ghost" onClick={() => setFresh(null)}>I have stored it</Button>
          </AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Make a key for a system that delivers data</CardTitle>
          <CardDescription>One key per system, named after it, so one key can be revoked without stopping the others.</CardDescription>
        </CardHeader>
        <CardContent>
          <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); void create(); }}>
            <div className="space-y-1.5">
              <Label htmlFor="key-name">System that delivers the data</Label>
              <Input id="key-name" className="w-72" value={name} onChange={(e) => setName(e.target.value)} placeholder="NCF platform" maxLength={80} />
            </div>
            <Button type="submit" disabled={busy || !name.trim()}><Plus /> Make key</Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Keys</CardTitle>
          <CardDescription>Only the first characters are shown. A revoked key stops being accepted at once.</CardDescription>
        </CardHeader>
        <CardContent>
          {keys === null ? <p className="py-4 text-sm text-muted-foreground">Loading…</p> : (
            <DataTable dense rows={keys} rowKey={(k) => k.id} label="API keys" empty="No key yet."
              columns={[
                { id: "name", header: "Delivers data", cell: (k) => <span className="inline-flex items-center gap-2 font-medium"><KeyRound className="size-4 text-muted-foreground" />{k.name}</span> },
                { id: "prefix", header: "Key starts", cell: (k) => <span className="font-mono text-xs">{k.prefix}…</span> },
                { id: "made", header: "Made", cell: (k) => <span className="leading-tight"><span className="block">{k.madeBy}</span><span className="block text-xs text-muted-foreground">{when(k.createdAt)}</span></span> },
                { id: "used", header: "Last delivery", cell: (k) => <span className="text-sm text-muted-foreground">{k.lastUsedAt ? when(k.lastUsedAt) : "never"}</span> },
                { id: "status", header: "Status", filter: (k) => (k.revokedAt ? "Revoked" : "Active"), cell: (k) => k.revokedAt ? <Pill tone="neutral" title={`Revoked by ${k.revokedBy ?? "?"}, ${when(k.revokedAt)}`}>Revoked</Pill> : <Pill tone="good">Active</Pill> },
                { id: "act", header: <span className="sr-only">Revoke</span>, nowrap: true, cell: (k) => !k.revokedAt && <Button size="sm" variant="outline" className="bg-card" onClick={() => void revoke(k)}>Revoke</Button> },
              ]} />
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>How this app receives data (for whoever sets up the other system)</CardTitle>
          <CardDescription>
            The other system posts its data to this app's address below, with its key in the Authorization header. The app checks the key, then takes the data in
            the same way as a file in Upload and preview: rows with errors are refused and listed in the upload log.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <div>
            <div className="mb-1 font-medium">NCF records, delivered by the NCF platform</div>
            <pre className="overflow-x-auto rounded-md border bg-muted p-3 font-mono text-xs">{`POST ${origin}/api/uploads
Authorization: Bearer <key>
Content-Type: application/json

{ "action": "ncfSync", "source": "NCF platform", "records": [ … NCF records … ] }`}</pre>
          </div>
          <div>
            <div className="mb-1 font-medium">SAP data as CSV, delivered by an export job (suppliers, items, PO lines, GRPO, lead times, holidays)</div>
            <pre className="overflow-x-auto rounded-md border bg-muted p-3 font-mono text-xs">{`POST ${origin}/api/uploads
Authorization: Bearer <key>
Content-Type: application/json

{ "action": "preview", "dataType": "po", "fileName": "po.csv", "content": "<the CSV text>" }
→ then { "action": "save", "batchId": <id from the preview> }`}</pre>
          </div>
          <p className="text-muted-foreground">The columns are the same as the templates in Upload and preview. Each delivery appears in the upload log under the key's name.</p>
        </CardContent>
      </Card>
    </div>
  );
}
