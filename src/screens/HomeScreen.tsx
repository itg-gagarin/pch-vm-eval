import { useEffect, useState } from "react";
import { ArrowRight, Database } from "lucide-react";
import { ROLE_LABELS } from "../../api/_lib/permissions";
import type { User } from "../App";
import { SCREEN_ICONS } from "@/components/screen-icons";
import { screensFor } from "../screens";
import { PageHeader } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

type Db = { status: "up"; migrationsApplied: number } | { status: "down"; reason: string };

const ABOUT: Record<string, string> = {
  upload: "Load suppliers, items, PO lines, receipts, lead times and holidays from CSV files, with a preview first.",
  settings: "Weights, grades, scoring tables, formulas, vendor-group switches and flag rules per period. Drafts are approved by the Div. Head.",
  runs: "Run a period with its approved settings: scope under AND and OR side by side, out-of-scope suppliers with reasons, data issues.",
  users: "Add users, give each one a role, remove or restore them.",
  audit: "Every change: who, when, before and after.",
};

export function HomeScreen({ user }: { user: User }) {
  const [db, setDb] = useState<Db | null>(null);
  useEffect(() => {
    fetch("/api/health").then((r) => r.json()).then((b) => setDb(b.database)).catch(() => setDb({ status: "down", reason: "no answer" }));
  }, []);

  const screens = screensFor(user.role).filter((s) => s.id !== "home");

  return (
    <>
      <PageHeader title={`Welcome, ${user.name}`} description={`Signed in as ${ROLE_LABELS[user.role]}`} />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {screens.map((s) => {
          const Icon = SCREEN_ICONS[s.id];
          return (
            <a key={s.id} href={`#/${s.id}`} className="group">
              <Card className="h-full transition-shadow group-hover:shadow-md">
                <CardHeader>
                  <div className="mb-2 flex size-9 items-center justify-center rounded-md bg-muted">{Icon && <Icon className="size-4" />}</div>
                  <CardTitle className="flex items-center gap-1">
                    {s.title}
                    <ArrowRight className="size-4 opacity-0 transition-opacity group-hover:opacity-100" />
                  </CardTitle>
                  <CardDescription>{ABOUT[s.id]}</CardDescription>
                </CardHeader>
              </Card>
            </a>
          );
        })}
        {screens.length === 0 && (
          <Card><CardHeader><CardDescription>Nothing to open yet for your role. Reports arrive in a later slice.</CardDescription></CardHeader></Card>
        )}
      </div>

      <Card>
        <CardHeader className="flex flex-row items-center gap-3">
          <Database className="size-4 text-muted-foreground" />
          <CardTitle className="text-sm font-medium">System status</CardTitle>
          <div className="flex-1" />
          {db === null ? (
            <Badge variant="outline">Checking…</Badge>
          ) : db.status === "up" ? (
            <Badge variant="outline" className="border-tone-good-border bg-tone-good-bg text-tone-good">Database up · {db.migrationsApplied} migrations</Badge>
          ) : (
            <Badge variant="destructive">Database down ({db.reason})</Badge>
          )}
        </CardHeader>
      </Card>
      <p className="text-sm text-muted-foreground">Scoring runs, reviews and reports arrive in later slices (see docs/PLAN.md).</p>
    </>
  );
}
