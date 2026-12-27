"use client";

import { useState } from "react";
import Image from "next/image";

import { Icon } from "@/app/components/ui";
import { getBookCoverUrl } from "@/lib/api";
import type { UserReadingOverviewSeriesDto } from "@/lib/api";
import { useTranslation } from "@/lib/i18n/context";
import { pagePosition, relativeDay, seriesPosition, volumeLabel } from "@/lib/progress/overview";
import { SeriesBooksGrid, useSeriesBooks } from "./SeriesBooks";
import type { SeriesView } from "./useSeriesView";
import { VolumeSegments } from "./VolumeSegments";

const SERIES_PREVIEW_COUNT = 12;

interface SeriesItemProps {
  item: UserReadingOverviewSeriesDto;
  userId: string;
  today: string;
}

function PositionText({ item }: { item: UserReadingOverviewSeriesDto }) {
  const { t } = useTranslation();
  const position = seriesPosition(item);

  if (position?.kind === "done") return <>{t("settings.readingOverview.allRead")}</>;
  if (!position) return <>{t("settings.readingOverview.volumesRead", { read: item.books_read, total: item.books_total })}</>;

  if (position.kind === "next") {
    return <>{t("settings.readingOverview.nextVolume", { volume: volumeLabel(position.volume) })}</>;
  }
  return <span className="text-warning">{pagePosition(position.volume, t)}</span>;
}

function Rating({ value }: { value: number | null }) {
  const { t } = useTranslation();
  if (value == null) return null;
  return (
    <span title={`${t("settings.readingOverview.myRating")}: ${value}/10`}>
      <span aria-hidden="true" className="text-muted-foreground">★ </span>
      {value}
    </span>
  );
}

function SeriesCover({ item, sizes }: { item: UserReadingOverviewSeriesDto; sizes: string }) {
  if (!item.first_book_id) {
    return (
      <span className="flex h-full w-full items-center justify-center text-muted-foreground/40">
        <Icon name="series" size="md" />
      </span>
    );
  }
  return <Image src={getBookCoverUrl(item.first_book_id)} alt="" fill sizes={sizes} className="object-cover" />;
}

function SeriesRow({ item, userId, today }: SeriesItemProps) {
  const { t, locale } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const { books, failed } = useSeriesBooks(userId, item.series_id, expanded);

  return (
    <li className="min-w-0 border-b border-border last:border-0">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((open) => !open)}
        className="group grid w-full grid-cols-[2.5rem_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 rounded-md py-2.5 text-left tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:grid-cols-[2.5rem_minmax(0,1fr)_minmax(0,1.2fr)_2.5rem_6.5rem_1rem]"
      >
        <span className="relative row-span-2 h-[3.75rem] w-10 overflow-hidden rounded bg-muted md:row-span-1">
          <SeriesCover item={item} sizes="40px" />
        </span>
        <span className="min-w-0">
          <span className="block truncate font-semibold text-foreground transition-colors group-hover:text-primary">
            {item.series_name}
          </span>
          <span className="block truncate text-sm text-muted-foreground">
            <PositionText item={item} />
          </span>
        </span>
        <span className="col-span-2 col-start-2 row-start-2 flex items-center gap-3 md:col-span-1 md:col-start-3 md:row-start-1">
          <VolumeSegments series={item} className="flex-1" />
          <span className="min-w-10 text-right text-sm text-muted-foreground">
            {item.books_read}/{item.books_total}
          </span>
        </span>
        <span className="hidden text-sm text-foreground md:block">
          <Rating value={item.user_rating} />
        </span>
        <span className="whitespace-nowrap text-right text-sm text-muted-foreground" title={item.last_read_at ?? undefined}>
          {relativeDay(item.last_read_at, today, locale, t)}
        </span>
        <Icon
          name="chevronRight"
          size="sm"
          className={`hidden text-muted-foreground transition-transform md:block ${expanded ? "rotate-90" : ""}`}
        />
      </button>
      {expanded && (
        <div className="md:pl-14">
          <SeriesBooksGrid books={books} failed={failed} booksTotal={item.books_total} />
        </div>
      )}
    </li>
  );
}

function SeriesCard({ item, userId }: SeriesItemProps) {
  const [expanded, setExpanded] = useState(false);
  const { books, failed } = useSeriesBooks(userId, item.series_id, expanded);

  return (
    <>
      <li className="min-w-0">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((open) => !open)}
          title={item.series_name}
          className="group block w-full rounded-lg text-left tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        >
          <span className="relative block aspect-[2/3] overflow-hidden rounded-lg bg-muted">
            <SeriesCover item={item} sizes="(max-width: 640px) 33vw, 180px" />
          </span>
          <VolumeSegments series={item} className="mt-2" />
          <span className="mt-1.5 flex items-baseline gap-2">
            <span className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground transition-colors group-hover:text-primary">
              {item.series_name}
            </span>
            <span className="shrink-0 text-xs text-foreground">
              <Rating value={item.user_rating} />
            </span>
          </span>
          <span className="block truncate text-xs text-muted-foreground">
            <PositionText item={item} />
          </span>
        </button>
      </li>
      {expanded && (
        <li className="col-span-full min-w-0">
          <SeriesBooksGrid books={books} failed={failed} booksTotal={item.books_total} />
        </li>
      )}
    </>
  );
}

interface SeriesListProps {
  series: UserReadingOverviewSeriesDto[];
  userId: string;
  view: SeriesView;
  today: string;
  emptyMessage: string;
}

export function SeriesList({ series, userId, view, today, emptyMessage }: SeriesListProps) {
  const { t } = useTranslation();
  const [showAll, setShowAll] = useState(false);

  if (series.length === 0) {
    return <p className="py-8 text-sm text-muted-foreground">{emptyMessage}</p>;
  }

  const visible = showAll ? series : series.slice(0, SERIES_PREVIEW_COUNT);
  const Item = view === "grid" ? SeriesCard : SeriesRow;

  return (
    <>
      <ul
        data-testid={`series-${view}`}
        className={view === "grid" ? "grid grid-cols-3 gap-4 pt-4 sm:grid-cols-4 lg:grid-cols-6" : undefined}
      >
        {visible.map((item) => (
          <Item key={item.series_id ?? `unclassified-${item.series_name}`} item={item} userId={userId} today={today} />
        ))}
      </ul>
      {series.length > SERIES_PREVIEW_COUNT && (
        <button
          type="button"
          onClick={() => setShowAll((all) => !all)}
          className="mt-4 text-sm font-medium text-primary hover:underline"
        >
          {showAll
            ? t("settings.readingOverview.showLess")
            : t("settings.readingOverview.showAll", { count: series.length })}
        </button>
      )}
    </>
  );
}
