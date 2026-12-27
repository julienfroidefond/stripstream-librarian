"use client";

import Image from "next/image";
import Link from "next/link";

import { getBookCoverUrl } from "@/lib/api";
import type { UserReadingOverviewItemDto } from "@/lib/api";
import { useTranslation } from "@/lib/i18n/context";
import { pagePercent, pagePosition, relativeDay } from "@/lib/progress/overview";

/** Five covers, seven where the row is wide enough; the series list holds the rest. */
const MAX_READS = 7;
const ALWAYS_VISIBLE = 5;

export function CurrentReads({ books, today }: { books: UserReadingOverviewItemDto[]; today: string }) {
  const { t, locale } = useTranslation();
  if (books.length === 0) return null;

  return (
    <section data-reveal>
      <h2 className="mb-3 text-lg font-semibold text-foreground">{t("settings.readingOverview.now")}</h2>
      <div className="flex gap-4 overflow-x-auto pb-1 stagger-deal sm:grid sm:grid-cols-5 lg:grid-cols-7">
        {books.slice(0, MAX_READS).map((book, index) => (
          <Link
            key={book.book_id}
            href={`/books/${book.book_id}` as any}
            title={book.title}
            className={`group w-28 shrink-0 tabular-nums sm:w-auto sm:min-w-0 ${index < ALWAYS_VISIBLE ? "block" : "block sm:hidden lg:block"}`}
          >
            <span className="relative block aspect-[2/3] overflow-hidden rounded-lg bg-muted">
              <Image src={getBookCoverUrl(book.book_id)} alt="" fill sizes="(max-width: 640px) 112px, 180px" className="object-cover" />
              <span className="absolute inset-x-0 bottom-0 h-1.5 bg-black/60">
                <span
                  className="block h-full bg-warning"
                  style={{ width: `${pagePercent(book.current_page, book.page_count)}%` }}
                />
              </span>
            </span>
            <span className="mt-2.5 block truncate text-sm font-semibold text-foreground transition-colors group-hover:text-primary">
              {book.series ?? book.title}
            </span>
            <span className="block truncate text-xs text-muted-foreground">
              {pagePosition(book, t)}
            </span>
            <span className="block truncate text-xs text-muted-foreground">
              {relativeDay(book.last_read_at, today, locale, t)}
            </span>
          </Link>
        ))}
      </div>
    </section>
  );
}
