/** Read state of the ages page, without React: views, side list, rows after a write. */

import type { AgeBrowsePage, AgeBrowseQuery, AgeSuggestion, AssignedAge } from "@/lib/api/ages";
import type { SeriesDto } from "@/lib/api/series";
import type { TranslateFunction } from "@/lib/i18n/dictionaries";

export const AGES_PAGE_SIZE = 100;

/** The scale the AI suggestions and the providers use; other values exist but are not offered. */
export const AGE_SCALE: readonly number[] = [0, 6, 12, 16, 18];

export type AgeView =
  | { readonly kind: "unrated" }
  | { readonly kind: "all" }
  | { readonly kind: "age"; readonly age: number };

export const UNRATED_VIEW: AgeView = { kind: "unrated" };
export const ALL_AGES_VIEW: AgeView = { kind: "all" };

/** First view of the page: the series still waiting for an age. */
export const INITIAL_AGE_BROWSE: AgeBrowseQuery = { noMinAge: true };

export function sameAgeView(a: AgeView, b: AgeView): boolean {
  if (a.kind === "age" && b.kind === "age") return a.age === b.age;
  return a.kind === b.kind;
}

export function ageQuery(view: AgeView, libraryId: string, q: string, page = 1): AgeBrowseQuery {
  return {
    ...(view.kind === "unrated" ? { noMinAge: true } : {}),
    ...(view.kind === "age" ? { minAge: view.age } : {}),
    libraryId: libraryId || undefined,
    q: q.trim() || undefined,
    page,
    limit: AGES_PAGE_SIZE,
  };
}

export function ageLabel(age: number, t: TranslateFunction): string {
  return age === 0 ? t("metadata.age.allAges") : t("genres.age", { age: String(age) });
}

/** Side list: the whole scale, empty ages included, plus the other values in use. */
export function ageList(facets: AgeBrowsePage["facets"]["ages"]): { age: number; count: number }[] {
  const counts = new Map(facets.map((facet) => [facet.min_age, facet.series_count]));
  return [...new Set([...AGE_SCALE, ...counts.keys()])]
    .sort((a, b) => a - b)
    .map((age) => ({ age, count: counts.get(age) ?? 0 }));
}

/** Show the stored ages on the visible rows, before the page is read again. */
export function applyAges(items: readonly SeriesDto[], stored: readonly AssignedAge[]): SeriesDto[] {
  const ages = new Map(stored.map((series) => [series.series_id, series.min_age]));
  return items.map((item) =>
    ages.has(item.series_id) ? { ...item, min_age: ages.get(item.series_id) ?? null } : item,
  );
}

export interface AgeWrite {
  readonly age: number | null;
  readonly seriesIds: readonly string[];
}

/** Accepting suggestions takes one write per age, not one per series. */
export function suggestionWrites(suggestions: readonly AgeSuggestion[]): AgeWrite[] {
  return [...new Set(suggestions.map((suggestion) => suggestion.min_age))].map((age) => ({
    age,
    seriesIds: suggestions.filter((s) => s.min_age === age).map((s) => s.series_id),
  }));
}
