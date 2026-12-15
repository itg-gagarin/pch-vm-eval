import { useState } from "react";
import { ChevronRight, ClipboardCheck, FlaskConical } from "lucide-react";
import { api } from "../api";
import { ROLE_LABELS, type Role } from "../../api/_lib/permissions";
import { Message } from "@/components/page";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export interface LoginInfo {
  provider: "dev" | "none";
  dummyUsers: { email: string; name: string; role: Role }[];
  /** Set only in production while the showcase exception is open (docs/DECISIONS.md). */
  showcaseUntil: string | null;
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
    <div className="flex min-h-svh items-center justify-center bg-muted/40 p-6">
      <div className="w-full max-w-md space-y-6">
        <div className="flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <ClipboardCheck className="size-5" />
          </div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight">Supplier Evaluation</h1>
            <p className="text-sm text-muted-foreground">VMS Release 1 · PCH-VM</p>
          </div>
        </div>

        {login.provider === "dev" ? (
          <Card>
            <CardHeader>
              <CardTitle>Sign in</CardTitle>
              <CardDescription>Choose a made-up user. Each one has a different role.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <Alert className="border-tone-warn-border bg-tone-warn-bg text-tone-warn">
                <FlaskConical />
                <AlertTitle>{login.showcaseUntil ? `Showcase until ${login.showcaseUntil}` : "Dummy login"}</AlertTitle>
                <AlertDescription className="text-tone-warn">
                  No password; made-up data only. The company login replaces this before go-live.
                </AlertDescription>
              </Alert>
              <div className="divide-y rounded-lg border">
                {login.dummyUsers.map((u) => (
                  <button
                    key={u.email}
                    disabled={busy}
                    onClick={() => void signIn(u.email)}
                    className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors first:rounded-t-lg last:rounded-b-lg hover:bg-muted disabled:opacity-50"
                  >
                    <span className="flex-1">
                      <span className="block text-sm font-medium">{ROLE_LABELS[u.role]}</span>
                      <span className="block text-xs text-muted-foreground">{u.name} · {u.email}</span>
                    </span>
                    <ChevronRight className="size-4 text-muted-foreground" />
                  </button>
                ))}
              </div>
              <Message kind="error">{error}</Message>
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardHeader>
              <CardTitle>Sign-in is not set up yet</CardTitle>
              <CardDescription>The company login (SPEC Q-02) is not connected in this environment.</CardDescription>
            </CardHeader>
          </Card>
        )}
      </div>
    </div>
  );
}
