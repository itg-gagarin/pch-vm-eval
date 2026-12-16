import { Suspense, lazy, useCallback, useEffect, useState } from "react";
import { Check, ChevronsUpDown, ClipboardCheck, FlaskConical, House, LogOut, ShieldX, UserRoundCog } from "lucide-react";
import { SCREEN_ICONS } from "@/components/screen-icons";
import { api } from "./api";
import { ROLE_LABELS, type Role } from "../api/_lib/permissions";
import { MENU_GROUPS, canOpen, redirectFor, screensFor } from "./screens";
import { ROLE_JOB } from "@/components/workflow";
import { LoginScreen, type LoginInfo } from "./screens/LoginScreen";
import { DashboardScreen } from "./screens/DashboardScreen";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

// The supplier page carries the chart library; it loads only when a supplier page opens.
// Screens load on first use, so the first page (Dashboard) downloads only what it needs.
const SupplierScreen = lazy(() => import("./screens/SupplierScreen").then((m) => ({ default: m.SupplierScreen })));
const RunScreen = lazy(() => import("./screens/RunScreen").then((m) => ({ default: m.RunScreen })));
const SettingsScreen = lazy(() => import("./screens/SettingsScreen").then((m) => ({ default: m.SettingsScreen })));
const MasterScreen = lazy(() => import("./screens/MasterScreen").then((m) => ({ default: m.MasterScreen })));
const UsersScreen = lazy(() => import("./screens/UsersScreen").then((m) => ({ default: m.UsersScreen })));
const ReportsScreen = lazy(() => import("./screens/ReportsScreen").then((m) => ({ default: m.ReportsScreen })));
const AuditScreen = lazy(() => import("./screens/AuditScreen").then((m) => ({ default: m.AuditScreen })));

export interface User {
  id: number;
  email: string;
  name: string;
  role: Role;
}

type AuthState = { state: "loading" } | { state: "error"; message: string } | { state: "ready"; user: User | null; login: LoginInfo };

/** The screen to show comes from the address after "#", e.g. #/users. */
function useRoute(): string {
  const read = () => {
    const route = window.location.hash.replace(/^#\/?/, "") || "home";
    // #/upload lives inside Master data; #/settings/users and #/settings/audit moved back to #/users and #/audit.
    const moved = redirectFor(route);
    if (moved) { window.history.replaceState(null, "", `#/${moved}`); return moved; }
    return route;
  };
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const onChange = () => setRoute(read());
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return route;
}

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");

export function App() {
  const [auth, setAuth] = useState<AuthState>({ state: "loading" });
  const route = useRoute();

  const refresh = useCallback(() => {
    api<{ user: User | null; login: LoginInfo }>("/api/auth")
      .then((r) => setAuth({ state: "ready", user: r.user, login: r.login }))
      .catch((e: Error) => setAuth({ state: "error", message: e.message }));
  }, []);
  useEffect(refresh, [refresh]);

  if (auth.state === "loading") {
    return <div className="flex min-h-svh items-center justify-center text-sm text-muted-foreground">Loading…</div>;
  }
  if (auth.state === "error") {
    return (
      <div className="flex min-h-svh items-center justify-center p-6">
        <Card className="w-full max-w-md">
          <CardHeader>
            <CardTitle>The app could not start</CardTitle>
            <CardDescription>{auth.message}</CardDescription>
          </CardHeader>
        </Card>
      </div>
    );
  }
  if (!auth.user) return <LoginScreen login={auth.login} onSignedIn={refresh} />;

  const user = auth.user;
  const screens = screensFor(user.role);
  const signOut = async () => {
    await api("/api/auth", { method: "DELETE" });
    window.location.hash = "";
    refresh();
  };

  // The address is the screen id, sometimes with more parts: #/runs/12 (a run), #/runs/12/supplier/34.
  const [screenId, ...parts] = route.split("/");
  const runPart = parts[0] && /^\d+$/.test(parts[0]) ? Number(parts[0]) : null;
  const supplierPart = parts[1] === "supplier" && /^\d+$/.test(parts[2] ?? "") ? Number(parts[2]) : null;
  const groups = MENU_GROUPS
    .map((g) => ({ ...g, items: g.ids.map((id) => screens.find((s) => s.id === id)).filter((s): s is NonNullable<typeof s> => !!s) }))
    .filter((g) => g.items.length > 0);
  // Showcase only: sign in again as another dummy role, to see the app as that role sees it.
  const dummyUsers = auth.login.provider === "dev" ? auth.login.dummyUsers : [];
  const switchRole = async (email: string, stay = false) => {
    await api("/api/auth", { method: "POST", body: { email } });
    if (!stay) window.location.hash = "#/home";
    refresh();
  };
  // Showcase only: act as the role whose turn it is, staying on the same page (used on the run).
  const actAs = dummyUsers.length > 0
    ? (role: Role) => { const d = dummyUsers.find((x) => x.role === role); if (d) void switchRole(d.email, true); }
    : undefined;

  const account = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" className="h-auto w-full justify-start gap-3 rounded-lg px-2 py-2 hover:bg-sidebar-accent" aria-label="Account menu">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-xs font-medium text-primary-foreground">{initials(user.name)}</span>
          <span className="min-w-0 flex-1 text-left leading-tight">
            <span className="block truncate text-sm font-medium">{user.name}</span>
            <span className="block truncate text-xs text-muted-foreground">{ROLE_LABELS[user.role]}</span>
          </span>
          <ChevronsUpDown className="size-4 text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" side="top" className="w-80">
        <DropdownMenuLabel className="font-normal">
          <div className="text-sm font-medium">{user.name}</div>
          <div className="text-xs text-muted-foreground">{user.email}</div>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {dummyUsers.length > 0 && (
          <>
            <DropdownMenuLabel className="flex items-center gap-1.5 text-xs font-normal text-muted-foreground"><UserRoundCog className="size-3.5" /> Switch role (showcase)</DropdownMenuLabel>
            {dummyUsers.map((d) => (
              <DropdownMenuItem key={d.email} onSelect={() => void switchRole(d.email)} className="flex-col items-start gap-0">
                <span className="flex w-full items-center gap-2 text-sm">{ROLE_LABELS[d.role as Role]}{d.email === user.email && <Check className="ml-auto size-4" />}</span>
                <span className="text-xs text-muted-foreground">{ROLE_JOB[d.role as Role]}</span>
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuItem onSelect={() => void signOut()}>
          <LogOut /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
  const dummy = auth.login.provider === "dev" && (
    <Badge variant="outline" className="gap-1 rounded-full border-tone-warn-border bg-tone-warn-bg text-tone-warn">
      <FlaskConical className="size-3" />
      {auth.login.showcaseUntil ? `Showcase until ${auth.login.showcaseUntil}` : "Dummy login"}
    </Badge>
  );

  return (
    <div className="flex min-h-svh bg-background print:bg-white">
      {/* Side menu (laptop screens) */}
      <aside className="sticky top-0 hidden h-svh w-64 shrink-0 flex-col px-3 py-4 md:flex print:hidden">
        <div className="flex items-center gap-3 px-2 pb-6">
          <div className="flex size-9 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <ClipboardCheck className="size-4" />
          </div>
          <div className="leading-tight">
            <div className="text-sm font-semibold">Supplier Evaluation</div>
            <div className="text-xs text-muted-foreground">VMS Release 1 · PCH-VM</div>
          </div>
        </div>
        <nav className="flex flex-1 flex-col gap-6 overflow-y-auto" aria-label="Main menu">
          {groups.map((g) => (
            <div key={g.label} className="flex flex-col gap-1">
              {g.label && <div className="px-2 pb-1 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">{g.label}</div>}
              {g.items.map((s) => {
                const Icon = SCREEN_ICONS[s.id] ?? House;
                const active = screenId === s.id;
                return (
                  <a
                    key={s.id}
                    href={`#/${s.id}`}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "flex items-center gap-2 rounded-lg px-2.5 py-2 text-sm text-foreground/80 transition-colors hover:bg-sidebar-accent hover:text-foreground",
                      active && "bg-primary font-medium text-primary-foreground hover:bg-primary hover:text-primary-foreground",
                    )}
                  >
                    <Icon className="size-4" />
                    {s.title}
                  </a>
                );
              })}
            </div>
          ))}
        </nav>
        <div className="flex flex-col gap-3 pt-4">
          <div className="px-2">{dummy}</div>
          <div className="rounded-xl border bg-card p-1">{account}</div>
          <div className="px-2 text-xs leading-relaxed text-muted-foreground">{ROLE_JOB[user.role]}</div>
          {dummy && <div className="px-2 text-xs text-muted-foreground">Real ITG data. The dummy login is reachable only behind Vercel sign-in.</div>}
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col md:py-2 md:pr-2 print:p-0">
        {/* Small screens: the menu becomes a row of links, the account sits on the right */}
        <header className="sticky top-0 z-10 flex items-center gap-2 border-b bg-background/95 px-4 py-2 backdrop-blur md:hidden print:hidden">
          <nav className="flex flex-1 gap-1 overflow-x-auto" aria-label="Main menu (small screens)">
            {screens.map((s) => (
              <a key={s.id} href={`#/${s.id}`} className={cn("rounded-md px-2 py-1 text-sm whitespace-nowrap", screenId === s.id ? "bg-primary font-medium text-primary-foreground" : "text-muted-foreground")}>
                {s.title}
              </a>
            ))}
          </nav>
          <div className="w-44 shrink-0">{account}</div>
        </header>

        <main className="flex-1 bg-panel md:rounded-2xl md:border print:border-0 print:bg-transparent">
          <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-4 py-6 md:px-8 md:py-8 print:max-w-none print:gap-4 print:p-0">
            <Suspense fallback={<p className="py-10 text-center text-sm text-muted-foreground">Loading…</p>}>
            {!canOpen(user.role, screenId) ? (
              <NoAccess />
            ) : (screenId === "runs" || screenId === "reports") && runPart !== null && supplierPart !== null ? (
              <SupplierScreen role={user.role} runId={runPart} supplierId={supplierPart} base={screenId} />
            ) : screenId === "reports" ? (
              <ReportsScreen key={user.role} initialRunId={runPart} />
            ) : screenId === "runs" ? (
              <RunScreen key={user.role} role={user.role} initialRunId={runPart} actAs={actAs} />
            ) : screenId === "settings" ? (
              <SettingsScreen role={user.role} section={parts[0] ?? "weights"} />
            ) : screenId === "users" ? (
              <UsersScreen me={user} />
            ) : screenId === "audit" ? (
              <AuditScreen />
            ) : screenId === "master" ? (
              <MasterScreen role={user.role} tab={parts[0] ?? "suppliers"} id={parts[1] && /^\d+$/.test(parts[1]) ? Number(parts[1]) : null} />
            ) : (
              <DashboardScreen user={user} />
            )}
            </Suspense>
          </div>
        </main>
      </div>
    </div>
  );
}

function NoAccess() {
  return (
    <Card className="mx-auto mt-10 max-w-md text-center">
      <CardHeader>
        <div className="mx-auto mb-2 flex size-10 items-center justify-center rounded-full bg-destructive/10 text-destructive">
          <ShieldX className="size-5" />
        </div>
        <CardTitle>No access</CardTitle>
        <CardDescription>Your role cannot open this screen. Ask the Admin (PMO) if you need access.</CardDescription>
      </CardHeader>
      <CardContent>
        <Button variant="outline" asChild><a href="#/home">Back to the Dashboard</a></Button>
      </CardContent>
    </Card>
  );
}
