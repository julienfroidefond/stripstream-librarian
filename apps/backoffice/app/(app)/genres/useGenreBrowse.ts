"use client";

import { useBrowseList, type BrowseRequest } from "@/app/components/useBrowseList";
import { browserApi, type GenreBrowsePage } from "@/lib/api/browser";
import type { GenreWrite } from "@/lib/genres/actions";
import { UNTAGGED_VIEW, applyWrites, browseQuery, viewAfterWrite, type GenreView } from "@/lib/genres/browse";

const fetchPage = ({ view, libraryId, q, page }: BrowseRequest<GenreView>, signal?: AbortSignal) =>
  browserApi.genres.browse(browseQuery(view, libraryId, q, page), signal);

/**
 * Read side of the genres page (ADR 0028). `reconcile` is the aftermath the
 * page hands to the write store.
 */
export function useGenreBrowse(initial: GenreBrowsePage) {
  const list = useBrowseList<GenreView, GenreBrowsePage>(initial, UNTAGGED_VIEW, fetchPage);
  return {
    ...list,
    facets: list.browse.facets,
    reconcile: (writes: readonly GenreWrite[]) =>
      list.reconcile(
        (shown) => applyWrites(shown, writes),
        (view) => writes.reduce(viewAfterWrite, view),
      ),
  };
}
