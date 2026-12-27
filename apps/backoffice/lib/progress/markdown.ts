/** Sorting and Markdown export of a user's reading overview (progress page). */

import type { UserReadingOverviewDto, UserReadingOverviewSeriesDto } from "../api/users";
import type { Locale } from "../i18n/types";

export type SeriesSort = "recent" | "rating";

/** Rating descending, unrated series last; ties keep the API order (last read). */
export function sortReadingSeries(
  series: UserReadingOverviewSeriesDto[],
  sort: SeriesSort,
): UserReadingOverviewSeriesDto[] {
  if (sort === "recent") return series;
  return [...series].sort((a, b) => (b.user_rating ?? -1) - (a.user_rating ?? -1));
}

interface MarkdownLabels {
  profile: string;
  summary: (booksRead: number, booksReading: number, seriesInProgress: number) => string;
  currentlyReading: string;
  ratedSeries: string;
  seriesInProgress: string;
  recentlyRead: string;
  pages: string;
  read: string;
  reading: string;
  lastRead: string;
}

const LABELS: Record<Locale, MarkdownLabels> = {
  fr: {
    profile: "Profil de lecture Stripstream",
    summary: (booksRead, booksReading, seriesInProgress) =>
      `${booksRead} livre(s) lu(s) · ${booksReading} en cours de lecture · ${seriesInProgress} série(s) en cours`,
    currentlyReading: "En cours de lecture",
    ratedSeries: "Séries notées (mes goûts)",
    seriesInProgress: "Séries en cours",
    recentlyRead: "Lus récemment",
    pages: "pages",
    read: "lus",
    reading: "en cours",
    lastRead: "dernière lecture",
  },
  en: {
    profile: "Stripstream reading profile",
    summary: (booksRead, booksReading, seriesInProgress) =>
      `${booksRead} book(s) read · ${booksReading} currently reading · ${seriesInProgress} series in progress`,
    currentlyReading: "Currently reading",
    ratedSeries: "Rated series (my tastes)",
    seriesInProgress: "Series in progress",
    recentlyRead: "Recently read",
    pages: "pages",
    read: "read",
    reading: "in progress",
    lastRead: "last read",
  },
};

function inline(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function pagePercent(currentPage: number, pageCount: number): number {
  return pageCount > 0 ? Math.round((currentPage / pageCount) * 100) : 0;
}

/** Plain Markdown digest for external agents: tastes (rated series) and current reads. */
export function buildReadingOverviewMarkdown(
  user: UserReadingOverviewDto,
  locale: Locale,
): string {
  const labels = LABELS[locale] ?? LABELS.en;
  const lines: string[] = [
    `# ${labels.profile} — ${inline(user.username)}`,
    "",
    labels.summary(user.books_read, user.books_reading, user.series_in_progress),
  ];

  const currentlyReading = user.currently_reading ?? [];
  if (currentlyReading.length > 0) {
    lines.push("", `## ${labels.currentlyReading}`, "");
    for (const book of currentlyReading) {
      const parts = [`**${inline(book.title)}**`];
      if (book.series) parts.push(inline(book.series));
      if (book.page_count > 0) {
        parts.push(
          `${book.current_page}/${book.page_count} ${labels.pages} (${pagePercent(book.current_page, book.page_count)}%)`,
        );
      }
      if (book.last_read_at) parts.push(`${labels.lastRead} ${book.last_read_at}`);
      lines.push(`- ${parts.join(" — ")}`);
    }
  }

  const rated = sortReadingSeries(user.series_progress ?? [], "rating").filter(
    (series) => series.user_rating != null,
  );
  if (rated.length > 0) {
    lines.push("", `## ${labels.ratedSeries}`, "");
    for (const series of rated) {
      lines.push(
        `- **${inline(series.series_name)}** — ${series.user_rating}/10 — ${series.books_read}/${series.books_total} ${labels.read}`,
      );
    }
  }

  const seriesInProgress = (user.series_progress ?? []).filter((series) => series.books_reading > 0);
  if (seriesInProgress.length > 0) {
    lines.push("", `## ${labels.seriesInProgress}`, "");
    for (const series of seriesInProgress) {
      const parts = [
        `**${inline(series.series_name)}**`,
        `${series.books_read}/${series.books_total} ${labels.read}`,
        `${series.books_reading} ${labels.reading}`,
      ];
      if (series.last_read_at) parts.push(`${labels.lastRead} ${series.last_read_at}`);
      lines.push(`- ${parts.join(" — ")}`);
    }
  }

  const recentlyRead = user.recently_read ?? [];
  if (recentlyRead.length > 0) {
    lines.push("", `## ${labels.recentlyRead}`, "");
    for (const book of recentlyRead) {
      const parts = [`**${inline(book.title)}**`];
      if (book.series) parts.push(inline(book.series));
      if (book.last_read_at) parts.push(book.last_read_at);
      lines.push(`- ${parts.join(" — ")}`);
    }
  }

  return `${lines.join("\n")}\n`;
}

export function readingOverviewFilename(username: string): string {
  const slug = username
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `stripstream-${slug || "profil"}.md`;
}

export function downloadMarkdownFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
    URL.revokeObjectURL(url);
  }
}
