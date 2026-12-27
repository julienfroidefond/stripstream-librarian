/**
 * Read state of the genres page, without React (ADR 0028).
 *
 * The page shows one view at a time (series without genre, every series, or
 * one genre) and sends one `GET /genres/browse` per change. This module turns
 * a view into that query and reconciles the visible rows after a write; the
 * writes themselves live in `lib/genres/actions.ts` (ADR 0035).
 */

import type { GenreBrowseQuery, GenreFacet } from "@/lib/api/genres";
import type { SeriesDto } from "@/lib/api/series";
import { matchesSearchText } from "@/lib/utils/search";
import type { GenreWrite } from "./actions";

export const GENRES_PAGE_SIZE = 100;

export type GenreView =
  | { readonly kind: "untagged" }
  | { readonly kind: "all" }
  | { readonly kind: "genre"; readonly name: string };

export const UNTAGGED_VIEW: GenreView = { kind: "untagged" };
export const ALL_VIEW: GenreView = { kind: "all" };

/** First view of the page: the series still waiting for a genre. */
export const INITIAL_GENRE_BROWSE: GenreBrowseQuery = { untagged: true };

export function sameView(a: GenreView, b: GenreView): boolean {
  if (a.kind === "genre" && b.kind === "genre") return a.name === b.name;
  return a.kind === b.kind;
}

export function browseQuery(view: GenreView, libraryId: string, q: string, page = 1): GenreBrowseQuery {
  return {
    ...(view.kind === "untagged" ? { untagged: true } : {}),
    ...(view.kind === "genre" ? { genres: [view.name] } : {}),
    libraryIds: libraryId ? [libraryId] : [],
    q: q.trim() || undefined,
    page,
    limit: GENRES_PAGE_SIZE,
  };
}

/** The view to show once a write is accepted: it follows a rename and leaves a deleted genre. */
export function viewAfterWrite(view: GenreView, write: GenreWrite): GenreView {
  if (view.kind !== "genre") return view;
  if (write.type === "rename" && write.from === view.name) return { kind: "genre", name: write.to };
  if (write.type === "delete" && write.name === view.name) return ALL_VIEW;
  return view;
}

function writeOnSeries(series: SeriesDto, write: GenreWrite): SeriesDto {
  const withGenre = (genre: string) =>
    series.genres.includes(genre) ? series : { ...series, genres: [...series.genres, genre] };
  const without = (genre: string) =>
    series.genres.includes(genre) ? { ...series, genres: series.genres.filter((g) => g !== genre) } : series;

  switch (write.type) {
    case "assign":
      return write.seriesIds.includes(series.series_id) ? withGenre(write.genre) : series;
    case "applySuggestion":
      return write.seriesId === series.series_id ? withGenre(write.genre) : series;
    case "unassign":
      return write.seriesId === series.series_id ? without(write.genre) : series;
    case "applyAgeSuggestion":
      return write.seriesId === series.series_id ? { ...series, min_age: write.minAge } : series;
    case "rename":
      return series.genres.includes(write.from)
        ? { ...series, genres: [...new Set(series.genres.map((g) => (g === write.from ? write.to : g)))] }
        : series;
    case "delete":
      return without(write.name);
  }
}

/** Reflect accepted writes on the visible rows, before the page is read again. */
export function applyWrites(items: readonly SeriesDto[], writes: readonly GenreWrite[]): SeriesDto[] {
  return items.map((item) => writes.reduce(writeOnSeries, item));
}

/**
 * Merge a fresh first page into the rows on screen. A series tagged from
 * "without genre" no longer matches the view, but removing it at once would
 * move the list under the pointer and prevent a second genre: visible rows
 * stay in place, with server data when the page still has it, until the view
 * changes.
 */
export function mergeFreshPage(shown: readonly SeriesDto[], fresh: readonly SeriesDto[]): SeriesDto[] {
  const byId = new Map(fresh.map((item) => [item.series_id, item]));
  const shownIds = new Set(shown.map((item) => item.series_id));
  return [
    ...shown.map((item) => byId.get(item.series_id) ?? item),
    ...fresh.filter((item) => !shownIds.has(item.series_id)),
  ];
}

/** Genres of the side list: most used first, filtered by the "find a genre" field. */
export function genreList(facets: readonly GenreFacet[], query: string): GenreFacet[] {
  return facets
    .filter((facet) => matchesSearchText(facet.name, query))
    .sort((a, b) => b.series_count - a.series_count || a.name.localeCompare(b.name));
}

export interface GenreOption {
  readonly name: string;
  /** The typed name does not exist yet: picking it creates the genre. */
  readonly isNew: boolean;
}

const MAX_OPTIONS = 8;

/**
 * Options offered while typing a genre. Existing genres come first (exact
 * match on top), so Enter reuses "Fantastique" rather than creating "fant";
 * creating stays available as the last option.
 */
export function genreOptions(
  genres: readonly string[],
  input: string,
  exclude: readonly string[] = [],
): GenreOption[] {
  const typed = input.trim();
  const same = (name: string) => name.toLowerCase() === typed.toLowerCase();
  const matches = genres
    .filter((name) => !exclude.includes(name) && matchesSearchText(name, typed))
    .sort((a, b) => Number(same(b)) - Number(same(a)))
    .slice(0, MAX_OPTIONS)
    .map((name) => ({ name, isNew: false }));
  const known = genres.some(same) || exclude.some(same);
  return typed && !known ? [...matches, { name: typed, isNew: true }] : matches;
}
