/** Recommended minimum age of series: browse by age, with the count of each. */

import { ageBrowsePath } from "./browser/ages";
import { apiFetch } from "./client";
import type { SeriesDto } from "./series";

export type AgeBrowseQuery = {
  /** Exact age (0 = all ages). */
  minAge?: number;
  /** Only series without an age. */
  noMinAge?: boolean;
  libraryId?: string;
  q?: string;
  page?: number;
  limit?: number;
};

export type AgeBrowsePage = {
  items: SeriesDto[];
  total: number;
  page: number;
  limit: number;
  /** Counts of the library scope, whatever the age and the search. */
  facets: {
    ages: { min_age: number; series_count: number }[];
    no_min_age: number;
    total: number;
  };
};

/** Age actually stored: the mature genre raises it to 16. */
export type AssignedAge = { series_id: string; min_age: number | null };

export type AgeSuggestion = { series_id: string; min_age: number; reason: string | null };

export async function fetchAgeBrowse(query: AgeBrowseQuery = {}): Promise<AgeBrowsePage> {
  return apiFetch<AgeBrowsePage>(ageBrowsePath("/ages/browse", query));
}
