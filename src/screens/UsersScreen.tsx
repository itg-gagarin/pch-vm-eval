import { useEffect, useState } from "react";
import { RotateCcw, Trash2, UserPlus } from "lucide-react";
import { api } from "../api";
import { ROLES, ROLE_LABELS, type Role } from "../../api/_lib/permissions";
import type { User } from "../App";
import { Message, PageHeader } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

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

export function UsersScreen({ me }: { me: User }) {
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
      <PageHeader title="Users and roles" description="Who can sign in, and what each person may do. Every change is in the audit trail." />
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
          <Table>
            <TableHeader>
              <TableRow><TableHead>Name</TableHead><TableHead>Email</TableHead><TableHead>Role</TableHead><TableHead>Status</TableHead><TableHead className="text-right" /></TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((u) => (
                <TableRow key={u.id} className={u.removed ? "text-muted-foreground" : ""}>
                  <TableCell className="font-medium">
                    {u.name}{String(me.id) === String(u.id) && <span className="ml-1 text-muted-foreground">(you)</span>}
                  </TableCell>
                  <TableCell>{u.email}</TableCell>
                  <TableCell>
                    <RoleSelect
                      value={u.role}
                      disabled={u.removed}
                      label={`Role of ${u.name}`}
                      onChange={(role) => void run(() => api("/api/users", { method: "PATCH", body: { id: Number(u.id), role } }), "Role changed.")}
                    />
                  </TableCell>
                  <TableCell>
                    {u.removed ? <Badge variant="secondary">Removed</Badge> : <Badge variant="outline" className="border-emerald-200 bg-emerald-50 text-emerald-700">Active</Badge>}
                  </TableCell>
                  <TableCell className="text-right">
                    <Button
                      variant={u.removed ? "outline" : "ghost"}
                      size="sm"
                      className={u.removed ? "" : "text-destructive hover:text-destructive"}
                      onClick={() => void run(() => api("/api/users", { method: "PATCH", body: { id: Number(u.id), removed: !u.removed } }), u.removed ? "User restored." : "User removed.")}
                    >
                      {u.removed ? <><RotateCcw /> Restore</> : <><Trash2 /> Remove</>}
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </>
  );
}
