import { useEffect, useState } from "react";
import { api } from "../api";
import { ROLES, ROLE_LABELS, type Role } from "../../api/_lib/permissions";
import type { User } from "../App";

interface Row {
  id: string;
  email: string;
  name: string;
  role: Role;
  removed: boolean;
  updated_by: string;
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
      <h1>Users and roles</h1>
      {error && <p className="bad">{error}</p>}
      {notice && <p className="good">{notice}</p>}
      <section>
        <h2>Add a user</h2>
        <form onSubmit={add} className="row">
          <input placeholder="Email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required />
          <input placeholder="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>
            {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
          </select>
          <button type="submit">Add</button>
        </form>
        <p className="muted">Use made-up names and emails while testing (CLAUDE.md section 5).</p>
      </section>
      <section>
        <h2>All users</h2>
        <table>
          <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {rows.map((u) => (
              <tr key={u.id} className={u.removed ? "removed" : ""}>
                <td>{u.name}{String(me.id) === String(u.id) && " (you)"}</td>
                <td>{u.email}</td>
                <td>
                  <select
                    value={u.role}
                    disabled={u.removed}
                    onChange={(e) => run(() => api("/api/users", { method: "PATCH", body: { id: Number(u.id), role: e.target.value } }), "Role changed.")}
                  >
                    {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
                  </select>
                </td>
                <td>{u.removed ? "Removed" : "Active"}</td>
                <td>
                  <button
                    className="link"
                    onClick={() => run(() => api("/api/users", { method: "PATCH", body: { id: Number(u.id), removed: !u.removed } }), u.removed ? "User restored." : "User removed.")}
                  >
                    {u.removed ? "Restore" : "Remove"}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
