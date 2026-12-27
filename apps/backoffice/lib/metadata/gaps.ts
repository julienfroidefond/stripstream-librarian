import type { BookDto, GapSummaryDto, SeriesDto } from "../api";
import type { TranslationKey } from "../i18n/fr";

export type GapTab = "series" | "books";

export interface GapDef {
  value: string;
  /** Name of the missing field ("Description", "Auteurs"…). */
  fieldKey: TranslationKey;
  /** Whether a person can fill it in by hand; the others only come from a provider or the indexer. */
  fillable: boolean;
  countKey: keyof GapSummaryDto;
}

export const SERIES_GAPS: readonly GapDef[] = [
  { value: "no_description", fieldKey: "metadata.missing.description", fillable: true, countKey: "series_no_description" },
  { value: "no_genre", fieldKey: "metadata.missing.genres", fillable: true, countKey: "series_no_genre" },
  { value: "no_authors", fieldKey: "metadata.missing.authors", fillable: true, countKey: "series_no_authors" },
  { value: "no_publishers", fieldKey: "metadata.missing.publishers", fillable: true, countKey: "series_no_publishers" },
  { value: "no_year", fieldKey: "metadata.missing.year", fillable: true, countKey: "series_no_year" },
  { value: "no_cover", fieldKey: "metadata.missing.cover", fillable: false, countKey: "series_no_cover" },
  { value: "no_min_age", fieldKey: "metadata.missing.minAge", fillable: true, countKey: "series_no_min_age" },
  { value: "no_status", fieldKey: "metadata.missing.status", fillable: true, countKey: "series_no_status" },
  { value: "no_total_volumes", fieldKey: "metadata.missing.totalVolumes", fillable: true, countKey: "series_no_total_volumes" },
  { value: "no_community_score", fieldKey: "metadata.missing.communityScore", fillable: false, countKey: "series_no_community_score" },
];

export const BOOKS_GAPS: readonly GapDef[] = [
  { value: "no_summary", fieldKey: "metadata.missing.summary", fillable: true, countKey: "books_no_summary" },
  { value: "no_isbn", fieldKey: "metadata.missing.isbn", fillable: true, countKey: "books_no_isbn" },
  { value: "no_cover", fieldKey: "metadata.missing.cover", fillable: false, countKey: "books_no_cover" },
  { value: "no_author", fieldKey: "metadata.missing.authors", fillable: true, countKey: "books_no_author" },
  { value: "no_publish_date", fieldKey: "metadata.missing.publishDate", fillable: true, countKey: "books_no_publish_date" },
  { value: "no_language", fieldKey: "metadata.missing.language", fillable: true, countKey: "books_no_language" },
  { value: "no_volume", fieldKey: "metadata.missing.volume", fillable: true, countKey: "books_no_volume" },
];

export function isGapTab(value: string | undefined): value is GapTab {
  return value === "series" || value === "books";
}

export function gapsForTab(tab: GapTab): readonly GapDef[] {
  return tab === "books" ? BOOKS_GAPS : SERIES_GAPS;
}

export function totalCountKey(tab: GapTab): keyof GapSummaryDto {
  return tab === "books" ? "books_total" : "series_total";
}

export function isValidGap(tab: GapTab, value: string | undefined): boolean {
  if (!value) return false;
  return gapsForTab(tab).some((gap) => gap.value === value);
}

/** Default view: everything missing at least one hand-fillable field. */
export const INCOMPLETE_VIEW = "incomplete";
/** No filter at all. */
export const ALL_VIEW = "all";

function incompleteCount(tab: GapTab, summary: GapSummaryDto | null): number | undefined {
  return tab === "books" ? summary?.books_incomplete : summary?.series_incomplete;
}

/**
 * Number of items to complete, `null` when unknown: summary unavailable, or an
 * API older than the `incomplete` filter (both are deployed separately).
 */
export function toCompleteCount(tab: GapTab, summary: GapSummaryDto | null): number | null {
  return incompleteCount(tab, summary) ?? null;
}

/**
 * The view a `gap` parameter selects. Falls back to the full list when the API
 * does not know `incomplete`: it would answer 400 and leave an empty page.
 */
export function resolveView(tab: GapTab, raw: string | undefined, summary: GapSummaryDto | null): string {
  if (raw === ALL_VIEW) return ALL_VIEW;
  if (raw && isValidGap(tab, raw)) return raw;
  return toCompleteCount(tab, summary) === null ? ALL_VIEW : INCOMPLETE_VIEW;
}

/**
 * Fields of the tab: those a person can fill in first, then by how often they
 * are missing. A field the API does not count yet is left out: it would also
 * refuse to filter on it.
 */
export function gapsByCount(tab: GapTab, summary: GapSummaryDto | null): { gap: GapDef; count: number }[] {
  return gapsForTab(tab)
    .filter((gap) => summary === null || summary[gap.countKey] !== undefined)
    .map((gap) => ({ gap, count: summary?.[gap.countKey] ?? 0 }))
    .sort((a, b) => Number(b.gap.fillable) - Number(a.gap.fillable) || b.count - a.count);
}

/**
 * Definitions of the given gap values, in the tab's order. The "to complete"
 * view leaves out what it does not ask for: cover and public rating.
 */
export function gapDefs(tab: GapTab, values: readonly string[], view: string = ALL_VIEW): GapDef[] {
  return gapsForTab(tab).filter(
    (gap) => values.includes(gap.value) && (gap.fillable || view !== INCOMPLETE_VIEW),
  );
}

/** What the list DTO alone tells about a series; used when its gap detail is unavailable. */
export function seriesGapsFromDto(series: SeriesDto): string[] {
  const missing: [string, boolean][] = [
    ["no_genre", series.genres.length === 0],
    ["no_year", series.start_year == null],
    ["no_min_age", series.min_age == null],
    ["no_status", !series.series_status],
    ["no_cover", !series.cover_url],
    ["no_community_score", series.community_score == null],
  ];
  return missing.filter(([, isMissing]) => isMissing).map(([value]) => value);
}

/** Missing fields of a book. The cover is not listed: the DTO cannot tell a pending cover from a failed one. */
export function bookGaps(book: BookDto): string[] {
  const missing: [string, boolean][] = [
    ["no_summary", !book.summary],
    ["no_isbn", !book.isbn],
    ["no_author", book.authors.length === 0 && !book.author],
    ["no_publish_date", !book.publish_date],
    ["no_language", !book.language],
    ["no_volume", book.volume == null],
  ];
  return missing.filter(([, isMissing]) => isMissing).map(([value]) => value);
}
