"use client";

import Image from "next/image";
import Link from "next/link";

import { getBookCoverUrl } from "@/lib/api";
import type { UserReadingOverviewItemDto } from "@/lib/api";
import { useTranslation } from "@/lib/i18n/context";
import { groupHistory, hasVolumeLabel, relativeDay, volumeLabel } from "@/lib/progress/overview";

/** Server-side cap of `recently_read`. */
const HISTORY_LIMIT = 30;

export function ReadingHistory({ books, today }: { books: UserReadingOverviewItemDto[]; today: string }) {
  const { t, locale } = useTranslation();

  if (books.length === 0) {
    return <p className="py-8 text-sm text-muted-foreground">{t("settings.readingOverview.noHistory")}</p>;
  }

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
      {books.length >= HISTORY_LIMIT && (
        <p className="text-xs text-muted-foreground">
          {t("settings.readingOverview.historyLimit", { count: HISTORY_LIMIT })}
        </p>
      )}
    </div>
  );
}
