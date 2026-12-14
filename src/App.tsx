import { useEffect, useState } from "react";

// Placeholder home screen until slice 1 (login, roles, audit) is built.
// It only shows whether the API and the database answer.

type Health =
  | { state: "loading" }
  | { state: "error"; message: string }
  | {
      state: "done";
      ok: boolean;
      database: { status: "up"; migrationsApplied: number } | { status: "down"; reason: string };
    };

export function App() {
  const [health, setHealth] = useState<Health>({ state: "loading" });

  useEffect(() => {
    fetch("/api/health")
      .then(async (r) => {
        const body = await r.json();
        setHealth({ state: "done", ok: body.ok, database: body.database });
      })
      .catch(() => setHealth({ state: "error", message: "The API did not answer." }));
  }, []);

  return (
    <main>
      <h1>Supplier Evaluation</h1>
      <p className="sub">VMS Release 1 · PCH-VM · development build</p>

      <section>
        <h2>System status</h2>
        {health.state === "loading" && <p>Checking…</p>}
        {health.state === "error" && <p className="bad">{health.message}</p>}
        {health.state === "done" && (
          <ul>
            <li>
              API: <span className="good">up</span>
            </li>
            <li>
              Database:{" "}
              {health.database.status === "up" ? (
                <span className="good">
                  up, {health.database.migrationsApplied} migration(s) applied
                </span>
              ) : (
                <span className="bad">down ({health.database.reason})</span>
              )}
            </li>
          </ul>
        )}
      </section>

      <section>
        <h2>What comes next</h2>
        <p>
          No screens are built yet. Slice 1 (login, roles and audit trail) starts once the owner
          approves <code>docs/PLAN.md</code>.
        </p>
      </section>
    </main>
  );
}
