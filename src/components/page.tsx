// Small building blocks shared by every screen: the page title and the success / error messages.
import type { ReactNode } from "react";
import { CircleAlert, CircleCheck } from "lucide-react";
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

/** A message after an action: red for errors, green for success. Nothing when the text is empty. */
export function Message({ kind, children }: { kind: "error" | "success"; children: ReactNode }) {
  if (!children) return null;
  const error = kind === "error";
  return (
    <Alert variant={error ? "destructive" : "default"} className={error ? "" : "border-tone-good-border bg-tone-good-bg text-tone-good"}>
      {error ? <CircleAlert /> : <CircleCheck className="text-tone-good" />}
      <AlertDescription className={error ? "" : "text-tone-good"}>{children}</AlertDescription>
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
