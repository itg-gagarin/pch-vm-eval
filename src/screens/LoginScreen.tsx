import { useState } from "react";
import { api } from "../api";
import { ROLE_LABELS, type Role } from "../../api/_lib/permissions";

export interface LoginInfo {
  provider: "dev" | "none";
  dummyUsers: { email: string; name: string; role: Role }[];
}

export function LoginScreen({ login, onSignedIn }: { login: LoginInfo; onSignedIn: () => void }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const signIn = async (email: string) => {
    setBusy(true);
    setError("");
    try {
      await api("/api/auth", { method: "POST", body: { email } });
      onSignedIn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <main>
      <h1>Supplier Evaluation</h1>
      <p className="sub">VMS Release 1 · PCH-VM</p>
      {login.provider === "dev" ? (
        <section>
          <h2>Sign in (dummy login)</h2>
          <p className="warn">
            Development only: made-up users, no password. The company login replaces this before go-live.
          </p>
          <ul className="choices">
            {login.dummyUsers.map((u) => (
              <li key={u.email}>
                <button disabled={busy} onClick={() => signIn(u.email)}>
                  {ROLE_LABELS[u.role]}
                </button>
                <span className="muted">{u.name} · {u.email}</span>
              </li>
            ))}
          </ul>
          {error && <p className="bad">{error}</p>}
        </section>
      ) : (
        <section>
          <h2>Sign-in is not set up yet</h2>
          <p>The company login (SPEC Q-02) is not connected in this environment.</p>
        </section>
      )}
    </main>
  );
}
