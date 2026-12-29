"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";

import { Button } from "@/app/components/ui";
import { getBookCoverUrl } from "@/lib/api";
import type { UserReadingOverviewDto, UserReadingOverviewItemDto } from "@/lib/api";
import { browserApi } from "@/lib/api/browser";
import { useTranslation } from "@/lib/i18n/context";
import { groupHistory, hasVolumeLabel, relativeDay, volumeLabel } from "@/lib/progress/overview";

export function ReadingHistory({ user, today }: { user: UserReadingOverviewDto; today: string }) {
  const { t, locale } = useTranslation();
  const [books, setBooks] = useState<UserReadingOverviewItemDto[]>(user.recently_read);
  const [total, setTotal] = useState(user.recently_read_total ?? user.recently_read.length);
  const [page, setPage] = useState(1);
  const [loadingMore, setLoadingMore] = useState(false);
  const [failed, setFailed] = useState(false);

  if (books.length === 0) {
    return <p className="py-8 text-sm text-muted-foreground">{t("settings.readingOverview.noHistory")}</p>;
  }

  const hasMore = books.length < total;

  const loadMore = async () => {
    const nextPage = page + 1;
    setLoadingMore(true);
    setFailed(false);
    try {
      const data = await browserApi.stats.readingOverviewHistory(user.user_id, nextPage);
      const seen = new Set(books.map((book) => book.book_id));
      const next = [...books, ...data.items.filter((book) => !seen.has(book.book_id))];
      setBooks(next);
      // An empty page means the history shrank behind our back: stop offering more.
      setTotal(data.items.length === 0 ? next.length : data.total);
      setPage(data.page);
    } catch {
      setFailed(true);
    } finally {
      setLoadingMore(false);
    }
  };

  return (
    <div className="space-y-6 pt-5 tabular-nums">
      {groupHistory(books, today, locale, t).map((period) => (
        <section key={period.key}>
          <h3 className="mb-1.5 text-sm font-semibold text-foreground">
            {period.label}
            <span className="ml-2 font-normal text-muted-foreground">
              {t("settings.readingOverview.volumeCount", { count: period.count })}
            </span>
          </h3>
          <ul>
            {period.entries.map((entry) => (
              <li key={entry.key} className="grid grid-cols-[1.75rem_minmax(0,1fr)_auto] items-center gap-x-3.5 py-1.5 sm:grid-cols-[1.75rem_minmax(0,1fr)_minmax(0,1fr)_6.5rem]">
                <span className="relative h-[42px] w-7 overflow-hidden rounded bg-muted">
                  <Image src={getBookCoverUrl(entry.books[0].book_id)} alt="" fill sizes="28px" className="object-cover" />
                </span>
                <Link
                  href={`/books/${entry.books[0].book_id}` as any}
                  className="truncate text-sm font-medium text-foreground transition-colors hover:text-primary"
                >
                  {entry.name}
                </Link>
                <span className="col-start-2 row-start-2 flex flex-wrap gap-x-2.5 text-sm sm:col-start-3 sm:row-start-1">
                  {entry.books.filter((book) => hasVolumeLabel(book) || entry.name !== book.title).map((book) => (
                    <Link
                      key={book.book_id}
                      href={`/books/${book.book_id}` as any}
                      title={book.title}
                      className="text-muted-foreground transition-colors hover:text-primary hover:underline"
                    >
                      {hasVolumeLabel(book) ? volumeLabel(book) : book.title}
                    </Link>
                  ))}
                </span>
                <span className="whitespace-nowrap text-right text-sm text-muted-foreground" title={entry.lastReadAt ?? undefined}>
                  {relativeDay(entry.lastReadAt, today, locale, t)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {hasMore && (
        <div className="space-y-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={loadingMore}
            aria-busy={loadingMore}
            onClick={loadMore}
          >
            {t("settings.readingOverview.loadMore")}
          </Button>
          {failed && (
            <p className="text-xs text-destructive">{t("settings.readingOverview.loadError")}</p>
          )}
        </div>
      )}
    </div>
  );
}
