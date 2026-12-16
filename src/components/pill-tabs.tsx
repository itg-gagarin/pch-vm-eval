// The one tab style for the whole app (user request 16 Dec 2026: "follow the Master data pills"):
// a row of rounded chips; the chosen one is filled with the main colour. An optional count sits in
// a small badge inside the chip.
import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";
import { TabsList, TabsTrigger } from "@/components/ui/tabs";

export function PillTabsList({ className, ...props }: ComponentProps<typeof TabsList>) {
  return <TabsList className={cn("h-auto group-data-horizontal/tabs:h-auto w-full flex-wrap justify-start gap-2 bg-transparent p-0", className)} {...props} />;
}

export function PillTab({ className, count, warn = false, children, ...props }: ComponentProps<typeof TabsTrigger> & { count?: ReactNode; warn?: boolean }) {
  return (
    <TabsTrigger
      className={cn(
        "group h-8 flex-none rounded-full border bg-card px-3 shadow-none data-[state=active]:border-primary data-[state=active]:bg-primary data-[state=active]:text-primary-foreground",
        className,
      )}
      {...props}
    >
      {children}
      {count !== undefined && (
        <span className={cn("nums ml-1 rounded-full px-1.5 text-xs group-data-[state=active]:bg-primary-foreground/20 group-data-[state=active]:text-primary-foreground",
          warn ? "bg-tone-warn-bg text-tone-warn" : "bg-muted text-muted-foreground")}>{count}</span>
      )}
    </TabsTrigger>
  );
}

/** The same chips as plain links, for menus inside a page that change the address (#/...). */
export function PillLinks({ items, active, label }: { items: { id: string; label: ReactNode; href: string; count?: ReactNode }[]; active: string; label: string }) {
  return (
    <nav aria-label={label} className="flex w-full flex-wrap gap-2">
      {items.map((i) => (
        <a key={i.id} href={i.href} aria-current={i.id === active ? "page" : undefined}
          className={cn("group inline-flex h-8 items-center rounded-full border bg-card px-3 text-sm font-medium whitespace-nowrap text-foreground/70 transition-colors hover:text-foreground",
            i.id === active && "border-primary bg-primary text-primary-foreground hover:text-primary-foreground")}>
          {i.label}
          {i.count !== undefined && (
            <span className={cn("nums ml-1 rounded-full bg-muted px-1.5 text-xs text-muted-foreground", i.id === active && "bg-primary-foreground/20 text-primary-foreground")}>{i.count}</span>
          )}
        </a>
      ))}
    </nav>
  );
}
