// The access flow made visible (user request 15 Dec 2026): who does what, where a run stands,
// who acts next, and why a button is greyed out. Shared by the Dashboard and the Runs screen.
import type { ReactNode } from "react";
import { Check, Info } from "lucide-react";
import { APPROVAL_FLOW, ROLE_LABELS, type Role } from "../../api/_lib/permissions";
import { cn } from "@/lib/utils";

/** One line per role: what this role does in the app (SPEC section 1). */
export const ROLE_JOB: Record<Role, string> = APPROVAL_FLOW ? {
  evaluator: "Loads data, prepares settings, runs a period, reviews flags and exclusions, then submits.",
  div_head: "Approves settings; checks every exclusion of a submitted run, then approves and locks it or sends it back.",
  buyer: "Reads the results of approved and locked runs.",
  management: "Reads master data and the results of approved and locked runs.",
  admin: "Can do everything every role can, and manages users, roles and API keys.",
} : {
  // Approval flow off (user request 16 Dec 2026, docs/DECISIONS.md).
  evaluator: "Loads data, keeps the settings up to date, runs a period and reviews flags and exclusions.",
  div_head: "Reads every run, its review and the PCH report.",
  buyer: "Reads the results and the PCH report.",
  management: "Reads master data, the results and the PCH report.",
  admin: "Can do everything every role can, and manages users, roles and API keys.",
};

export type RunStatus = "draft" | "submitted" | "locked";
export interface ReviewCounts { exclusions: number; openFlags: number; openHolds: number; clearedFlags: number; realPriceChanges: number; notes: number }

type StepState = "done" | "current" | "todo";
interface Step { label: string; who: string; state: StepState; note?: string }

/** The six steps of a period, with the run's place in them. */
export function runSteps(status: RunStatus | null, review: ReviewCounts | null): Step[] {
  const has = status !== null;
  const reviewDone = status === "submitted" || status === "locked";
  return [
    { label: "Data", who: "Evaluator", state: "done" },
    { label: "Settings", who: "Evaluator, Div. Head approves", state: "done" },
    { label: "Run", who: "Evaluator", state: has ? "done" : "current" },
    {
      label: "Review", who: "Evaluator", state: !has ? "todo" : reviewDone ? "done" : "current",
      note: review && status === "draft" ? (review.openHolds ? `${review.openHolds} hold flag${review.openHolds === 1 ? "" : "s"} open` : `${review.openFlags} flag${review.openFlags === 1 ? "" : "s"} · ${review.exclusions} exclusion${review.exclusions === 1 ? "" : "s"}`) : undefined,
    },
    { label: "Submit", who: "Evaluator", state: reviewDone ? "done" : "todo" },
    { label: "Approve and lock", who: "Div. Head", state: status === "locked" ? "done" : status === "submitted" ? "current" : "todo" },
  ];
}

/** Who acts next, in one sentence, from the viewer's role. */
export function nextStep(status: RunStatus | null, role: Role, review: ReviewCounts | null): { mine: boolean; text: string } {
  if (status === null) return role === "evaluator"
    ? { mine: true, text: "Choose a period with approved settings and press Run." }
    : { mine: false, text: "Waiting for the evaluator to run a period." };
  if (status === "draft") {
    if (role === "evaluator") {
      return review?.openHolds
        ? { mine: true, text: `Your turn: clear the ${review.openHolds} "hold from scoring" flag${review.openHolds === 1 ? "" : "s"} in Review (each with a note), then submit.` }
        : { mine: true, text: "Your turn: check flags, exclude lines with a reason where needed, then Submit for approval." };
    }
    return { mine: false, text: "The evaluator is reviewing this draft. The Div. Head acts once it is submitted." };
  }
  if (status === "submitted") {
    return role === "div_head"
      ? { mine: true, text: "Your turn: check every exclusion and flag in Review, then Approve and lock, or Send back with a note." }
      : { mine: false, text: "Submitted. Waiting for the Div. Head to approve and lock it, or send it back." };
  }
  return { mine: false, text: "Approved and locked: it never changes. A re-run makes a new version." };
}

export function StepBar({ status, review, role }: { status: RunStatus | null; review: ReviewCounts | null; role: Role }) {
  const steps = runSteps(status, review);
  const next = nextStep(status, role, review);
  return (
    <div className="space-y-3" data-testid="step-bar">
      <ol className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {steps.map((s, i) => (
          <li key={s.label} aria-current={s.state === "current" ? "step" : undefined}
            className={cn("flex items-start gap-2 rounded-lg border px-3 py-2",
              s.state === "current" ? "border-primary bg-primary/5" : s.state === "done" ? "bg-card" : "bg-muted/40 text-muted-foreground")}>
            <span className={cn("mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold",
              s.state === "done" ? "bg-primary text-primary-foreground" : s.state === "current" ? "border-2 border-primary text-primary" : "border text-muted-foreground")}>
              {s.state === "done" ? <Check className="size-3" /> : i + 1}
            </span>
            <span className="min-w-0 leading-tight">
              <span className="block text-sm font-medium">{s.label}</span>
              <span className="block truncate text-xs text-muted-foreground">{s.note ?? s.who}</span>
            </span>
          </li>
        ))}
      </ol>
      <p className={cn("flex items-start gap-2 text-sm", next.mine ? "font-medium text-foreground" : "text-muted-foreground")}>
        <Info className="mt-0.5 size-4 shrink-0" /> {next.text}
      </p>
    </div>
  );
}

/** A greyed-out control's reason, shown under or beside it (and as a tooltip via `title`). */
export function Why({ children }: { children: ReactNode }) {
  if (!children) return null;
  return <span className="text-xs text-muted-foreground">{children}</span>;
}

export const roleName = (r: Role) => ROLE_LABELS[r];
