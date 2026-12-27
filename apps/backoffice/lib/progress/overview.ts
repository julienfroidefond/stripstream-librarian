/** Pure view logic of the reading overview (progress page). */

import type {
  UserReadingOverviewItemDto,
  UserReadingOverviewSeriesDto,
  UserReadingOverviewVolumeDto,
} from "../api/users";
import type { TranslateFunction } from "../i18n/dictionaries";
import type { Locale } from "../i18n/types";

export type SeriesFilter = "current" | "done" | "all";

const DAY_MS = 86_400_000;
const RELATIVE_DAYS = 14;

export function pagePercent(currentPage: number, pageCount: number): number {
  return pageCount > 0 ? Math.min(100, Math.round((currentPage / pageCount) * 100)) : 0;
}

type VolumeRef = Pick<UserReadingOverviewVolumeDto, "volume" | "volume_type">;

const NO_LABEL = "—";

export function hasVolumeLabel(ref: VolumeRef): boolean {
  return volumeLabel(ref) !== NO_LABEL;
}

export function volumeLabel({ volume, volume_type }: VolumeRef): string {
  if (volume_type === "hs") return volume != null ? `HS ${volume}` : "HS";
  if (volume_type === "oneshot") return "OS";
  if (volume_type === "integral") return volume != null ? `Int ${volume}` : "Int";
  return volume != null ? `T${volume}` : NO_LABEL;
}

/** "T4, page 9/12", without the parts that are unknown. */
export function pagePosition(
  book: VolumeRef & { current_page: number; page_count: number },
  t: TranslateFunction,
): string {
  const label = volumeLabel(book);
  if (book.page_count <= 0) return label;
  const pages = { page: book.current_page, total: book.page_count };
  return hasVolumeLabel(book)
    ? t("settings.readingOverview.volumePage", { volume: label, ...pages })
    : t("settings.readingOverview.pageOnly", pages);
}

/**
 * Same rule as the series status everywhere else: specials (`hs`) do not keep
 * a series open, unless one is being read or the series only has specials.
 */
export function isSeriesDone(series: UserReadingOverviewSeriesDto): boolean {
  if (series.books_reading > 0) return false;
  const main = series.volumes.filter((volume) => volume.volume_type !== "hs");
  if (main.length > 0) return main.every((volume) => volume.status === "read");
  return series.books_read >= series.books_total;
}

function searchable(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

/** Case- and accent-insensitive search combined with the state filter. */
export function filterReadingSeries(
  series: UserReadingOverviewSeriesDto[],
  filter: SeriesFilter,
  query: string,
): UserReadingOverviewSeriesDto[] {
  const needle = searchable(query);
  return series.filter(
    (item) =>
      (filter === "all" || isSeriesDone(item) === (filter === "done")) &&
      searchable(item.series_name).includes(needle),
  );
}

export type SeriesPosition =
  | { kind: "reading" | "next"; volume: UserReadingOverviewVolumeDto }
  | { kind: "done" }
  | null;

/** Where the reader stands: the open volume, else the first unread one. */
export function seriesPosition(series: UserReadingOverviewSeriesDto): SeriesPosition {
  const reading = series.volumes.find((volume) => volume.status === "reading");
  if (reading) return { kind: "reading", volume: reading };
  if (isSeriesDone(series)) return { kind: "done" };
  const next = series.volumes.find((volume) => volume.status === "unread");
  return next ? { kind: "next", volume: next } : null;
}

/** Up to this many volumes, an expanded series shows them all. */
const FULL_LIST_MAX = 16;
const WINDOW_SIZE = 8;
const WINDOW_BEFORE = 2;

/**
 * Volumes worth showing first in a long series: a few already read, then the
 * open (or next unread) one and what follows. The end of the series when done.
 */
export function volumesAroundPosition<T extends { status: UserReadingOverviewVolumeDto["status"] }>(books: T[]): T[] {
  if (books.length <= FULL_LIST_MAX) return books;
  const reading = books.findIndex((book) => book.status === "reading");
  const current = reading >= 0 ? reading : books.findIndex((book) => book.status === "unread");
  const last = books.length - WINDOW_SIZE;
  const start = current < 0 ? last : Math.min(Math.max(current - WINDOW_BEFORE, 0), last);
  return books.slice(start, start + WINDOW_SIZE);
}

/** Both dates are `YYYY-MM-DD`, so whole UTC days compare without timezone drift. */
function daysBetween(date: string, today: string): number {
  return Math.round((Date.parse(today) - Date.parse(date)) / DAY_MS);
}

function formatUtc(date: string, locale: Locale, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" }).format(new Date(date));
}

export function relativeDay(date: string | null, today: string, locale: Locale, t: TranslateFunction): string {
  if (!date) return "—";
  const days = daysBetween(date, today);
  if (Number.isNaN(days)) return date;
  if (days <= 0) return t("settings.readingOverview.today");
  if (days === 1) return t("settings.readingOverview.yesterday");
  if (days < RELATIVE_DAYS) return t("settings.readingOverview.daysAgo", { count: days });
  const sameYear = date.slice(0, 4) === today.slice(0, 4);
  return formatUtc(date, locale, { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) });
}

export interface HistoryEntry {
  key: string;
  /** Series name, or the book title for a book without a series. */
  name: string;
  lastReadAt: string | null;
  /** In reading order (lowest volume first). */
  books: UserReadingOverviewItemDto[];
}

export interface HistoryPeriod {
  key: string;
  label: string;
  count: number;
  entries: HistoryEntry[];
}

/** Group finished books by period, then by series, keeping the API order (latest first). */
export function groupHistory(
  books: UserReadingOverviewItemDto[],
  today: string,
  locale: Locale,
  t: TranslateFunction,
): HistoryPeriod[] {
  const periods = new Map<string, HistoryPeriod>();

  for (const book of books) {
    const date = book.last_read_at;
    let key = "undated";
    let label = t("settings.readingOverview.undated");
    if (date && daysBetween(date, today) < 7) {
      key = "week";
      label = t("settings.readingOverview.thisWeek");
    } else if (date) {
      key = date.slice(0, 7);
      const month = formatUtc(date, locale, { month: "long", year: "numeric" });
      label =
        key === today.slice(0, 7)
          ? t("settings.readingOverview.earlierThisMonth")
          : month.charAt(0).toUpperCase() + month.slice(1);
    }

    const period = periods.get(key) ?? { key, label, count: 0, entries: [] };
    periods.set(key, period);
    period.count += 1;

    const entryKey = book.series_id ?? book.book_id;
    const entry = period.entries.find((item) => item.key === entryKey);
    if (entry) entry.books.push(book);
    else {
      period.entries.push({
        key: entryKey,
        name: (book.series_id && book.series) || book.title,
        lastReadAt: date,
        books: [book],
      });
    }
  }

  for (const period of periods.values()) {
    for (const entry of period.entries) {
      entry.books.sort((a, b) => (a.volume ?? Number.MAX_SAFE_INTEGER) - (b.volume ?? Number.MAX_SAFE_INTEGER));
    }
  }
  return [...periods.values()];
}
