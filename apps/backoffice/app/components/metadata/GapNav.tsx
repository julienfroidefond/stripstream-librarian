import Link from "next/link";

import { SideItemContent, SideSeparator, sideItemClass } from "@/app/components/SideList";
import type { GapSummaryDto } from "@/lib/api";
import type { TranslateFunction } from "@/lib/i18n/dictionaries";
import {
  ALL_VIEW,
  INCOMPLETE_VIEW,
  gapsByCount,
  toCompleteCount,
  totalCountKey,
  type GapTab,
} from "@/lib/metadata/gaps";

interface GapNavProps {
  tab: GapTab;
  /** Selected view: `incomplete`, `all` or a gap value. */
  view: string;
  summary: GapSummaryDto | null;
  /** Query of the page once `gap` is set to the given view. */
  queryFor: (view: string) => Record<string, string>;
  t: TranslateFunction;
}

/** Left list of the metadata page: what to complete, then each field, most often missing first. */
export function GapNav({ tab, view, summary, queryFor, t }: GapNavProps) {
  const entry = (value: string, label: string, count: number | null) => (
    <Link
      key={value}
      href={{ pathname: "/metadata", query: queryFor(value) }}
      aria-current={view === value ? "page" : undefined}
      className={sideItemClass(view === value)}
    >
      <SideItemContent label={label} count={count} />
    </Link>
  );
  const toComplete = toCompleteCount(tab, summary);

  return (
    <nav
      aria-label={t("metadata.views")}
      className="flex min-w-0 gap-1 overflow-x-auto pb-1 md:sticky md:top-20 md:flex-col md:gap-0.5 md:overflow-visible md:pb-0"
    >
      {toComplete !== null && (
        <>
          {entry(INCOMPLETE_VIEW, t("metadata.toComplete"), toComplete)}
          <SideSeparator />
        </>
      )}
      {gapsByCount(tab, summary).map(({ gap, count }) => entry(gap.value, t(gap.fieldKey), summary ? count : null))}
      <SideSeparator />
      {entry(
        ALL_VIEW,
        t(tab === "series" ? "metadata.allSeries" : "metadata.allBooks"),
        summary?.[totalCountKey(tab)] ?? null,
      )}
    </nav>
  );
}
