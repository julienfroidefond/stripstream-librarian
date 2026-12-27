import type { ReactNode } from "react";

/** Look of one entry of a page's left list (views, fields, genres). */
export function sideItemClass(active: boolean): string {
  return `flex shrink-0 items-center justify-between gap-3 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${
    active ? "bg-accent font-semibold text-foreground" : "text-muted-foreground hover:text-foreground"
  }`;
}

export function SideItemContent({ label, count }: { label: ReactNode; count?: number | null }) {
  return (
    <>
      <span className="min-w-0 truncate">{label}</span>
      {count != null && <span className="font-normal tabular-nums opacity-80">{count}</span>}
    </>
  );
}

/** Separator between groups; the list is a single scrolling row on mobile. */
export function SideSeparator() {
  return <span aria-hidden="true" className="my-2 hidden h-px bg-border md:block" />;
}
