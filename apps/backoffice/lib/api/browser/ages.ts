/** Browser-side minimum ages. */

import type { Locale } from "@/lib/i18n/types";
import type { AgeBrowsePage, AgeBrowseQuery, AgeSuggestion, AssignedAge } from "../ages";
import { browserFetch, withQuery } from "./transport";

/** Shared by the browser client and the server loader so both send the same query. */
export function ageBrowsePath(path: string, query: AgeBrowseQuery): string {
  return withQuery(path, {
    min_age: query.minAge,
    no_min_age: query.noMinAge ? "true" : undefined,
    library_id: query.libraryId || undefined,
    q: query.q?.trim() || undefined,
    page: query.page,
    limit: query.limit,
  });
}

export const agesApi = {
  browse(query: AgeBrowseQuery, signal?: AbortSignal): Promise<AgeBrowsePage> {
    return browserFetch<AgeBrowsePage>(ageBrowsePath("/api/ages/browse", query), { signal });
  },

  /** Set the same age on several series; `null` clears it. */
  assign(seriesIds: readonly string[], minAge: number | null): Promise<AssignedAge[]> {
    return browserFetch<AssignedAge[]>("/api/ages/assign", {
      method: "POST",
      body: { series_ids: seriesIds, min_age: minAge },
    });
  },

  aiSuggest(seriesIds: readonly string[], language: Locale): Promise<{ suggestions: AgeSuggestion[] }> {
    return browserFetch<{ suggestions: AgeSuggestion[] }>("/api/ages/ai-suggest", {
      method: "POST",
      body: { series_ids: seriesIds, language },
    });
  },
};
