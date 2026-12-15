import { useCallback, useEffect, useState } from "react";
import { ChevronsUpDown, ClipboardCheck, FlaskConical, House, LogOut, ShieldX } from "lucide-react";
import { SCREEN_ICONS } from "@/components/screen-icons";
import { api } from "./api";
import { ROLE_LABELS, can, type Role } from "../api/_lib/permissions";
import { canOpen, screensFor } from "./screens";
import { LoginScreen, type LoginInfo } from "./screens/LoginScreen";
import { HomeScreen } from "./screens/HomeScreen";
import { UsersScreen } from "./screens/UsersScreen";
import { AuditScreen } from "./screens/AuditScreen";
import { UploadScreen } from "./screens/UploadScreen";
import { SettingsScreen } from "./screens/SettingsScreen";
import { RunScreen } from "./screens/RunScreen";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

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

  return (
    <div className="flex min-h-svh bg-muted/40">
      {/* Side menu (laptop screens) */}
      <aside className="sticky top-0 hidden h-svh w-60 shrink-0 flex-col border-r bg-background md:flex">
        <div className="flex h-14 items-center gap-2 border-b px-4">
          <div className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <ClipboardCheck className="size-4" />
          </div>
          <div className="leading-tight">
            <div className="text-sm font-semibold">Supplier Evaluation</div>
            <div className="text-xs text-muted-foreground">VMS Release 1 · PCH-VM</div>
          </div>
        </div>
        <nav className="flex flex-1 flex-col gap-1 p-3" aria-label="Main menu">
          {screens.map((s) => {
            const Icon = SCREEN_ICONS[s.id] ?? House;
            return (
              <a
                key={s.id}
                href={`#/${s.id}`}
                aria-current={route === s.id ? "page" : undefined}
                className={cn(
                  "flex items-center gap-2 rounded-md px-2.5 py-2 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
                  route === s.id && "bg-muted font-medium text-foreground",
                )}
              >
                <Icon className="size-4" />
                {s.title}
              </a>
            );
          })}
        </nav>
        <div className="border-t p-3 text-xs text-muted-foreground">Made-up data only while testing.</div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-10 flex h-14 items-center gap-3 border-b bg-background/95 px-4 backdrop-blur md:px-6">
          {/* Small screens: the menu becomes a row of links */}
          <nav className="flex gap-1 overflow-x-auto md:hidden" aria-label="Main menu (small screens)">
            {screens.map((s) => (
              <a key={s.id} href={`#/${s.id}`} className={cn("rounded-md px-2 py-1 text-sm whitespace-nowrap", route === s.id ? "bg-muted font-medium" : "text-muted-foreground")}>
                {s.title}
              </a>
            ))}
          </nav>
          <div className="flex-1" />
          {auth.login.provider === "dev" && (
            <Badge variant="outline" className="gap-1 border-amber-300 bg-amber-50 text-amber-800">
              <FlaskConical className="size-3" />
              {auth.login.showcaseUntil ? `Showcase until ${auth.login.showcaseUntil}` : "Dummy login"}
            </Badge>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" className="h-10 gap-2 px-2" aria-label="Account menu">
                <span className="flex size-7 items-center justify-center rounded-full bg-primary text-xs font-medium text-primary-foreground">
                  {initials(user.name)}
                </span>
                <span className="hidden text-left leading-tight sm:block">
                  <span className="block text-sm font-medium">{user.name}</span>
                  <span className="block text-xs text-muted-foreground">{ROLE_LABELS[user.role]}</span>
                </span>
                <ChevronsUpDown className="size-4 text-muted-foreground" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuLabel className="font-normal">
                <div className="text-sm font-medium">{user.name}</div>
                <div className="text-xs text-muted-foreground">{user.email}</div>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => void signOut()}>
                <LogOut /> Sign out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 space-y-6 p-4 md:p-8">
          {!canOpen(user.role, route) ? (
            <NoAccess />
          ) : route === "users" ? (
            <UsersScreen me={user} />
          ) : route === "audit" ? (
            <AuditScreen />
          ) : route === "runs" ? (
            <RunScreen role={user.role} />
          ) : route === "settings" ? (
            <SettingsScreen role={user.role} />
          ) : route === "upload" ? (
            <UploadScreen canUpload={can(user.role, "data.upload")} />
          ) : (
            <HomeScreen user={user} />
          )}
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
        <Button variant="outline" asChild><a href="#/home">Back to Home</a></Button>
      </CardContent>
    </Card>
  );
}
