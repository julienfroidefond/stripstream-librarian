/** Pure view logic of the yearly reading recap ("Mon année"). */

import type { UserReadingYearDto } from "../api/users";
import type { Locale } from "../i18n/types";

const MONTH_COUNT = 12;

function intlLocale(locale: Locale): string {
  return locale === "fr" ? "fr-FR" : "en-US";
}

/** Short month labels (January first), for the monthly chart axis. */
export function monthShortLabels(locale: Locale): string[] {
  const formatter = new Intl.DateTimeFormat(intlLocale(locale), { month: "short", timeZone: "UTC" });
  return Array.from({ length: MONTH_COUNT }, (_, index) =>
    formatter.format(new Date(Date.UTC(2024, index, 1))),
  );
}

/** Long month label ("janvier", "January"), capitalized for use in a sentence. */
export function monthLabel(month: number, locale: Locale): string {
  const safe = month >= 1 && month <= MONTH_COUNT ? month - 1 : 0;
  const label = new Intl.DateTimeFormat(intlLocale(locale), { month: "long", timeZone: "UTC" }).format(
    new Date(Date.UTC(2024, safe, 1)),
  );
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/** Month with the most books read; the first one wins a tie, `null` when nothing was read. */
export function bestMonth(
  monthly: Pick<UserReadingYearDto["monthly"][number], "month" | "books_read">[],
): Pick<UserReadingYearDto["monthly"][number], "month" | "books_read"> | null {
  let best: Pick<UserReadingYearDto["monthly"][number], "month" | "books_read"> | null = null;
  for (const row of monthly) {
    if (row.books_read <= 0) continue;
    if (!best || row.books_read > best.books_read) best = row;
  }
  return best;
}

/** Highest monthly book count, used to scale the bars. */
export function maxBooksRead(monthly: Pick<UserReadingYearDto["monthly"][number], "books_read">[]): number {
  return monthly.reduce((max, row) => Math.max(max, row.books_read), 0);
}

/** Relative bar length (0-100); any non-zero value keeps a readable minimum. */
export function barPercent(value: number, max: number, minimum = 8): number {
  if (value <= 0 || max <= 0) return 0;
  return Math.max(minimum, Math.round((value / max) * 100));
}

/** Average pages per finished book, `0` when no book was read. */
export function averagePages(pagesRead: number, booksRead: number): number {
  if (booksRead <= 0) return 0;
  return Math.round(pagesRead / booksRead);
}

/** Year switcher options: every year with reads plus the current and selected ones, newest first. */
export function yearOptions(availableYears: number[], currentYear: number, selectedYear?: number): number[] {
  const years = new Set<number>();
  for (const year of [...availableYears, currentYear, ...(selectedYear != null ? [selectedYear] : [])]) {
    if (Number.isInteger(year) && year > 0) years.add(year);
  }
  return [...years].sort((a, b) => b - a);
}

/** Twelve month rows (January first), zero-filling the months the API left out. */
export function monthlySeries(monthly: UserReadingYearDto["monthly"]): UserReadingYearDto["monthly"] {
  const byMonth = new Map<number, UserReadingYearDto["monthly"][number]>();
  for (const row of monthly) {
    if (Number.isInteger(row.month) && row.month >= 1 && row.month <= MONTH_COUNT) {
      byMonth.set(row.month, row);
    }
  }
  return Array.from({ length: MONTH_COUNT }, (_, index) => {
    const month = index + 1;
    return byMonth.get(month) ?? { month, books_read: 0, pages_read: 0 };
  });
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/**
 * Runtime guard for the recap payload before it is rendered. The API always
 * returns this shape; the guard keeps a degraded or unexpected response from
 * crashing the whole progress page (the caller shows its retry state instead).
 */
export function isReadingYear(value: unknown): value is UserReadingYearDto {
  if (!isObject(value)) return false;
  if (!isFiniteNumber(value.year)) return false;
  for (const key of ["books_read", "pages_read", "active_days", "best_streak", "series_read", "series_completed"]) {
    if (!isFiniteNumber(value[key])) return false;
  }
  for (const key of ["available_years", "monthly", "top_series", "top_genres", "top_authors"]) {
    if (!Array.isArray(value[key])) return false;
  }
  if (!Array.isArray(value.available_years) || !value.available_years.every(isFiniteNumber)) return false;
  if (!Array.isArray(value.monthly) || !value.monthly.every((row) => isObject(row) && isFiniteNumber(row.month))) {
    return false;
  }
  if (
    !Array.isArray(value.top_series) ||
    !value.top_series.every(
      (row) => isObject(row) && typeof row.series_id === "string" && typeof row.series_name === "string",
    )
  ) {
    return false;
  }
  if (
    !Array.isArray(value.top_genres) ||
    !value.top_genres.every((row) => isObject(row) && typeof row.genre === "string")
  ) {
    return false;
  }
  if (
    !Array.isArray(value.top_authors) ||
    !value.top_authors.every((row) => isObject(row) && typeof row.author === "string")
  ) {
    return false;
  }
  if (value.favorite_series !== null && typeof value.favorite_series !== "string") return false;
  return true;
}
