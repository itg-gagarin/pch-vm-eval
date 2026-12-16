import { useEffect, useState } from "react";
import { RotateCcw, Trash2, UserPlus } from "lucide-react";
import { api } from "../api";
import { ROLES, ROLE_LABELS, type Role } from "../../api/_lib/permissions";
import type { User } from "../App";
import { Message, PageHeader } from "@/components/page";
import { DataTable } from "@/components/data-table";
import { Pill } from "@/components/status";
import { Avatar } from "./runs/shared";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

interface Row {
  id: string;
  email: string;
  name: string;
  role: Role;
  removed: boolean;
  updated_by: string;
}

function RoleSelect({ value, onChange, disabled, label }: { value: Role; onChange: (r: Role) => void; disabled?: boolean; label: string }) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as Role)} disabled={disabled}>
      <SelectTrigger className="w-full min-w-48" aria-label={label}><SelectValue /></SelectTrigger>
      <SelectContent>
        {ROLES.map((r) => <SelectItem key={r} value={r}>{ROLE_LABELS[r]}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

export function UsersScreen({ me, embedded = false }: { me: User; embedded?: boolean }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [form, setForm] = useState({ email: "", name: "", role: "buyer" as Role });

  const load = () => api<{ users: Row[] }>("/api/users").then((r) => setRows(r.users)).catch((e: Error) => setError(e.message));
  useEffect(() => { void load(); }, []);

  const run = async (what: () => Promise<unknown>, done: string) => {
    setError("");
    setNotice("");
    try {
      await what();
      setNotice(done);
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const add = (ev: React.FormEvent) => {
    ev.preventDefault();
    void run(async () => {
      await api("/api/users", { method: "POST", body: form });
      setForm({ email: "", name: "", role: "buyer" });
    }, "User added.");
  };

  return (
    <>
      {!embedded && <PageHeader title="Users and roles" description="Who can sign in, and what each person may do. Every change is in the audit trail." />}
      <Message kind="error">{error}</Message>
      <Message kind="success">{notice}</Message>

      <Card>
        <CardHeader>
          <CardTitle>Add a user</CardTitle>
          <CardDescription>Use made-up names and emails while testing (CLAUDE.md section 5).</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={add} className="grid gap-4 md:grid-cols-[1fr_1fr_1fr_auto] md:items-end">
            <div className="grid gap-2">
              <Label htmlFor="new-email">Email</Label>
              <Input id="new-email" type="email" placeholder="name@example.test" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="new-name">Name</Label>
              <Input id="new-name" placeholder="Full name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
            </div>
            <div className="grid gap-2">
              <Label>Role</Label>
              <RoleSelect value={form.role} onChange={(role) => setForm({ ...form, role })} label="Role of the new user" />
            </div>
            <Button type="submit"><UserPlus /> Add</Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>All users</CardTitle>
          <CardDescription>{rows.filter((r) => !r.removed).length} active, {rows.filter((r) => r.removed).length} removed.</CardDescription>
        </CardHeader>
        <CardContent>
          <DataTable dense rows={rows} rowKey={(u) => u.id} label="All users" empty="No users yet."
            search={(u) => `${u.name} ${u.email} ${u.role}`} searchPlaceholder="Search name, email or role"
            rowClassName={(u) => (u.removed ? "text-muted-foreground" : undefined)}
            columns={[
              // Name with the email under it: one column, so the list fits beside the Settings menu.
              { id: "name", header: "Name · email", sort: (u) => u.name, cell: (u) => (
                <span className="flex items-center gap-2.5">
                  <Avatar name={u.name} />
                  <span className="min-w-0 leading-tight">
                    <span className="block font-medium">{u.name}{String(me.id) === String(u.id) && <span className="ml-1 font-normal text-muted-foreground">(you)</span>}</span>
                    <span className="block max-w-56 truncate text-xs text-muted-foreground" title={u.email}>{u.email}</span>
                  </span>
                </span>
              ) },
              { id: "role", header: "Role", sort: (u) => u.role, cell: (u) => (
                <RoleSelect value={u.role} disabled={u.removed} label={`Role of ${u.name}`}
                  onChange={(role) => void run(() => api("/api/users", { method: "PATCH", body: { id: Number(u.id), role } }), "Role changed.")} />
              ) },
              { id: "status", header: "Status", sort: (u) => (u.removed ? 1 : 0), filter: (u) => (u.removed ? "Removed" : "Active"), cell: (u) => (u.removed ? <Pill tone="neutral">Removed</Pill> : <Pill tone="good">Active</Pill>) },
              { id: "act", header: <span className="sr-only">Actions</span>, align: "right", nowrap: true, cell: (u) => (
                <Button variant={u.removed ? "outline" : "ghost"} size="sm" className={u.removed ? "" : "text-destructive hover:text-destructive"}
                  onClick={() => void run(() => api("/api/users", { method: "PATCH", body: { id: Number(u.id), removed: !u.removed } }), u.removed ? "User restored." : "User removed.")}>
                  {u.removed ? <><RotateCcw /> Restore</> : <><Trash2 /> Remove</>}
                </Button>
              ) },
            ]} />
        </CardContent>
      </Card>
    </>
  );
}
