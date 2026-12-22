// Small building blocks shared by every screen: the page title and the success / error messages.
import type { ReactNode } from "react";
import { CircleAlert, CircleCheck, TriangleAlert } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";

export function PageHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {description && <p className="text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}

/** A message after an action: red for errors, amber for warnings, green for success. Nothing when the text is empty. */
export function Message({ kind, children }: { kind: "error" | "warn" | "success"; children: ReactNode }) {
  if (!children) return null;
  if (kind === "error") return <Alert variant="destructive"><CircleAlert /><AlertDescription>{children}</AlertDescription></Alert>;
  const tone = kind === "warn" ? "border-tone-warn-border bg-tone-warn-bg text-tone-warn" : "border-tone-good-border bg-tone-good-bg text-tone-good";
  return (
    <Alert className={tone}>
      {kind === "warn" ? <TriangleAlert className="text-tone-warn" /> : <CircleCheck className="text-tone-good" />}
      <AlertDescription className={kind === "warn" ? "text-tone-warn" : "text-tone-good"}>{children}</AlertDescription>
    </Alert>
  );
}

/** Dates and times in Indonesian format, Jakarta time (SPEC 3.13). */
export function when(iso: string, withSeconds = false): string {
  return new Date(iso).toLocaleString("id-ID", {
    timeZone: "Asia/Jakarta", dateStyle: "medium", timeStyle: withSeconds ? "medium" : "short",
  });
}

/** Numbers in Indonesian format: 12.500. */
export const num = (v: number) => v.toLocaleString("id-ID");
