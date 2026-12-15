// Coloured state pills (owner's reference screen, 15 Dec 2026): a soft tint, a darker text and a
// 1px border per state. A pill always means a state or a count, never decoration.
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export type Tone = "good" | "warn" | "bad" | "info" | "neutral";

const TONE_CLASS: Record<Tone, string> = {
  good: "border-tone-good-border bg-tone-good-bg text-tone-good",
  warn: "border-tone-warn-border bg-tone-warn-bg text-tone-warn",
  bad: "border-tone-bad-border bg-tone-bad-bg text-tone-bad",
  info: "border-tone-info-border bg-tone-info-bg text-tone-info",
  neutral: "border-tone-neutral-border bg-tone-neutral-bg text-tone-neutral",
};
export const TONE_TEXT: Record<Tone, string> = {
  good: "text-tone-good", warn: "text-tone-warn", bad: "text-tone-bad", info: "text-tone-info", neutral: "text-tone-neutral",
};
export const TONE_BAR: Record<Tone, string> = {
  good: "bg-tone-good", warn: "bg-tone-warn", bad: "bg-tone-bad", info: "bg-tone-info", neutral: "bg-tone-neutral-border",
};

export function Pill({ tone = "neutral", icon, children, className, title }: { tone?: Tone; icon?: ReactNode; children: ReactNode; className?: string; title?: string }) {
  return (
    <span title={title} className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap [&_svg]:size-3", TONE_CLASS[tone], className)}>
      {icon}
      {children}
    </span>
  );
}

/** Grade band lower limits from the run's approved settings (Q-01). */
export type GradeBands = { A: number | null; B: number | null; C: number | null; D: number | null };

/**
 * How a score reads: good at or above grade B, watch from grade D up to B, poor below grade D.
 * Without approved grade bands the defaults 80 / 60 apply (the bands are set before any run).
 */
export function scoreTone(v: number | null, bands?: GradeBands | null): Tone {
  if (v === null) return "neutral";
  const good = bands?.B ?? 80;
  const watch = bands?.D ?? 60;
  return v >= good ? "good" : v >= watch ? "warn" : "bad";
}
export const TONE_WORD: Record<Tone, string> = { good: "Good", warn: "Watch", bad: "Poor", info: "Info", neutral: "n/a" };

/** A score as a coloured pill: "92,9". n/a stays grey and shows its reason on hover. */
export function ScorePill({ value, bands, reason }: { value: number | null; bands?: GradeBands | null; reason?: string }) {
  const tone = scoreTone(value, bands);
  return (
    <Pill tone={tone} title={value === null ? reason : TONE_WORD[tone]} className="nums min-w-12 justify-center">
      {value === null ? "n/a" : (Math.round(value * 10) / 10).toLocaleString("id-ID")}
    </Pill>
  );
}

/** Grade as a pill: A and B good, C and D watch, E poor (SPEC 3.9 actions). */
export const GRADE_TONE: Record<string, Tone> = { A: "good", B: "good", C: "warn", D: "warn", E: "bad" };
export function GradePill({ grade, title, size = "md" }: { grade: string | null; title?: string; size?: "md" | "lg" }) {
  if (!grade) return <Pill tone="neutral" title={title} className={size === "lg" ? "px-3 py-1 text-sm" : ""}>No grade</Pill>;
  return (
    <Pill tone={GRADE_TONE[grade] ?? "neutral"} title={title} className={cn("justify-center font-semibold", size === "lg" ? "min-w-10 px-3 py-1 text-base" : "min-w-7")}>
      {grade}
    </Pill>
  );
}
