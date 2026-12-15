import { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import { ROLE_LABELS, can, type Role } from "../api/_lib/permissions";
import { canOpen, screensFor } from "./screens";
import { LoginScreen, type LoginInfo } from "./screens/LoginScreen";
import { HomeScreen } from "./screens/HomeScreen";
import { UsersScreen } from "./screens/UsersScreen";
import { AuditScreen } from "./screens/AuditScreen";
import { UploadScreen } from "./screens/UploadScreen";

export interface User {
  id: number;
  email: string;
  name: string;
  role: Role;
}

type AuthState = { state: "loading" } | { state: "error"; message: string } | { state: "ready"; user: User | null; login: LoginInfo };

/** The screen to show comes from the address after "#", e.g. #/users. */
function useRoute(): string {
  const read = () => window.location.hash.replace(/^#\/?/, "") || "home";
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const onChange = () => setRoute(read());
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return route;
}

export function App() {
  const [auth, setAuth] = useState<AuthState>({ state: "loading" });
  const route = useRoute();

  const refresh = useCallback(() => {
    api<{ user: User | null; login: LoginInfo }>("/api/auth")
      .then((r) => setAuth({ state: "ready", user: r.user, login: r.login }))
      .catch((e: Error) => setAuth({ state: "error", message: e.message }));
  }, []);
  useEffect(refresh, [refresh]);

  if (auth.state === "loading") return <main><p>Loading…</p></main>;
  if (auth.state === "error") return <main><p className="bad">The app could not start: {auth.message}</p></main>;
  if (!auth.user) return <LoginScreen login={auth.login} onSignedIn={refresh} />;

  const user = auth.user;
  const signOut = async () => {
    await api("/api/auth", { method: "DELETE" });
    window.location.hash = "";
    refresh();
  };

  return (
    <div className="layout">
      <header>
        <strong>Supplier Evaluation</strong>
        <nav>
          {screensFor(user.role).map((s) => (
            <a key={s.id} href={`#/${s.id}`} className={route === s.id ? "active" : ""}>
              {s.title}
            </a>
          ))}
        </nav>
        <span className="who">
          {user.name} · {ROLE_LABELS[user.role]}
          {auth.login.provider === "dev" && <span className="tag">dummy login</span>}
          <button className="link" onClick={signOut}>Sign out</button>
        </span>
      </header>
      <main>
        {!canOpen(user.role, route) ? (
          <NoAccess />
        ) : route === "users" ? (
          <UsersScreen me={user} />
        ) : route === "audit" ? (
          <AuditScreen />
        ) : route === "upload" ? (
          <UploadScreen canUpload={can(user.role, "data.upload")} />
        ) : (
          <HomeScreen user={user} />
        )}
      </main>
    </div>
  );
}

function NoAccess() {
  return (
    <section>
      <h2>No access</h2>
      <p>Your role cannot open this screen. Ask the Admin (PMO) if you need access.</p>
      <p><a href="#/home">Back to Home</a></p>
    </section>
  );
}
