"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";

import { JacketGrid } from "@/app/components/motion/JacketGrid";
import { Icon } from "@/app/components/ui";
import { getBookCoverUrl } from "@/lib/api";
import type { UserReadingOverviewSeriesBookDto } from "@/lib/api";
import { browserApi } from "@/lib/api/browser";
import { useTranslation } from "@/lib/i18n/context";
import { pagePercent, volumeLabel, volumesAroundPosition } from "@/lib/progress/overview";

function VolumeTile({ book }: { book: UserReadingOverviewSeriesBookDto }) {
  const pct = pagePercent(book.current_page, book.page_count);
  const isUnread = book.status === "unread";

  return (
    <Link href={`/books/${book.book_id}` as any} className="group block" title={book.title}>
      <div
        className={`relative aspect-[2/3] rounded-md overflow-hidden bg-muted ring-1 ring-border/60 ${
          isUnread ? "opacity-45 grayscale group-hover:opacity-80" : ""
        } transition-opacity`}
      >
        <Image src={getBookCoverUrl(book.book_id)} alt={book.title} fill sizes="96px" className="object-cover" />
        {book.status === "read" && (
          <span className="absolute top-1 right-1 w-4 h-4 rounded-full bg-success text-white flex items-center justify-center shadow">
            <Icon name="check" size="sm" className="w-3 h-3" />
          </span>
        )}
        {book.status === "reading" && (
          <div className="absolute bottom-0 inset-x-0 h-1 bg-black/40">
            <div className="h-full bg-warning" style={{ width: `${pct}%` }} />
          </div>
        )}
      </div>
      <p className="text-2xs text-muted-foreground mt-1 truncate tabular-nums">
        {volumeLabel(book)}
        {book.status === "reading" && book.page_count > 0 && (
          <span className="text-warning"> · {book.current_page}/{book.page_count}</span>
        )}
      </p>
      <p className="text-xs text-foreground truncate leading-tight group-hover:text-primary transition-colors">
        {book.title}
      </p>
    </Link>
  );
}

export function useSeriesBooks(userId: string, seriesId: string | null, enabled: boolean) {
  const [books, setBooks] = useState<UserReadingOverviewSeriesBookDto[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!enabled || books) return;
    let cancelled = false;
    browserApi.stats.readingOverviewSeriesBooks(userId, seriesId ?? undefined)
      .then((data) => {
        if (cancelled) return;
        setFailed(false);
        setBooks(data);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [userId, seriesId, enabled, books]);

  return { books, failed };
}

export function SeriesBooksGrid({
  books,
  failed,
  booksTotal,
}: {
  books: UserReadingOverviewSeriesBookDto[] | null;
  failed: boolean;
  booksTotal: number;
}) {
  const { t } = useTranslation();
  const [showAll, setShowAll] = useState(false);

  if (failed) {
    return <p className="text-xs text-destructive pt-1 pb-4">{t("settings.readingOverview.loadError")}</p>;
  }

  const nearby = books && volumesAroundPosition(books);
  const isLong = books != null && nearby != null && nearby.length < books.length;

  return (
    <div className="pb-4">
      <JacketGrid className="grid grid-cols-4 sm:grid-cols-6 xl:grid-cols-8 gap-3 pt-1">
        {books && nearby
          ? (showAll ? books : nearby).map((book) => <VolumeTile key={book.book_id} book={book} />)
          : Array.from({ length: Math.max(1, Math.min(booksTotal, 8)) }, (_, i) => (
              <div key={i} data-testid="volume-skeleton">
                <div className="aspect-[2/3] rounded-md bg-muted animate-pulse" />
                <div className="h-2.5 w-8 mt-1.5 rounded bg-muted animate-pulse" />
              </div>
            ))}
      </JacketGrid>
      {isLong && (
        <button
          type="button"
          onClick={() => setShowAll((all) => !all)}
          className="mt-3 text-sm font-medium text-primary hover:underline"
        >
          {showAll
            ? t("settings.readingOverview.showLess")
            : t("settings.readingOverview.showAllVolumes", { count: books.length })}
        </button>
      )}
    </div>
  );
}
