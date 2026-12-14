import { useEffect, useState } from "react";
import { ROLE_LABELS } from "../../api/_lib/permissions";
import type { User } from "../App";
import { screensFor } from "../screens";

type Db = { status: "up"; migrationsApplied: number } | { status: "down"; reason: string };

export function HomeScreen({ user }: { user: User }) {
  const [db, setDb] = useState<Db | null>(null);
  useEffect(() => {
    fetch("/api/health").then((r) => r.json()).then((b) => setDb(b.database)).catch(() => setDb({ status: "down", reason: "no answer" }));
  }, []);

  return (
    <>
      <h1>Welcome, {user.name}</h1>
      <p className="sub">Signed in as {ROLE_LABELS[user.role]}</p>
      <section>
        <h2>What you can open</h2>
        <ul>
          {screensFor(user.role).filter((s) => s.id !== "home").map((s) => (
            <li key={s.id}><a href={`#/${s.id}`}>{s.title}</a></li>
          ))}
        </ul>
        <p className="muted">Scoring runs, reviews and reports arrive in later slices (see docs/PLAN.md).</p>
      </section>
      <section>
        <h2>System status</h2>
        <p>
          Database:{" "}
          {db === null ? "checking…" : db.status === "up"
            ? <span className="good">up, {db.migrationsApplied} migration(s) applied</span>
            : <span className="bad">down ({db.reason})</span>}
        </p>
      </section>
    </>
  );
}
