"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { toast } from "@/app/components/ui";
import type { SeriesDto } from "@/lib/api";
import { browserApi, browserErrorMessage, type GenreBrowsePage } from "@/lib/api/browser";
import type { GenreWrite } from "@/lib/genres/actions";
import {
  UNTAGGED_VIEW,
  applyWrites,
  browseQuery,
  mergeFreshPage,
  viewAfterWrite,
  type GenreView,
} from "@/lib/genres/browse";
import { useTranslation } from "@/lib/i18n/context";

interface Query {
  readonly view: GenreView;
  readonly libraryId: string;
  readonly q: string;
}

const SEARCH_DEBOUNCE_MS = 300;

/**
 * Read side of the genres page (ADR 0028): one query, its visible rows and the
 * facets. `reconcile` is the aftermath the page hands to the write store.
 */
export function useGenreBrowse(initial: GenreBrowsePage) {
  const { t } = useTranslation();
  const [query, setQuery] = useState<Query>({ view: UNTAGGED_VIEW, libraryId: "", q: "" });
  const [search, setSearchText] = useState("");
  const [browse, setBrowse] = useState(initial);
  const [items, setItems] = useState<SeriesDto[]>(initial.items);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  /** Latest requested query: a write's late reload must not use a stale closure. */
  const queryRef = useRef(query);
  /** Query the visible rows answer to; rows are only kept in place for the same one. */
  const shownRef = useRef(query);
  const requestRef = useRef<AbortController | null>(null);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const load = useCallback(async () => {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    const requested = queryRef.current;
    const keepRows = shownRef.current === requested;
    if (!keepRows) setLoading(true);
    try {
      const page = await browserApi.genres.browse(
        browseQuery(requested.view, requested.libraryId, requested.q),
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setBrowse(page);
      setItems((shown) => (keepRows ? mergeFreshPage(shown, page.items) : page.items));
      shownRef.current = requested;
    } catch (error) {
      if (controller.signal.aborted) return;
      toast(browserErrorMessage(error, t("common.error")), "error");
    } finally {
      if (requestRef.current === controller) setLoading(false);
    }
  }, [t]);

  const change = useCallback(
    (patch: Partial<Query>) => {
      clearTimeout(searchTimer.current);
      queryRef.current = { ...queryRef.current, ...patch };
      setQuery(queryRef.current);
      return load();
    },
    [load],
  );

  const setSearch = (text: string) => {
    setSearchText(text);
    clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => void change({ q: text.trim() }), SEARCH_DEBOUNCE_MS);
  };

  const showView = (view: GenreView) => {
    setSearchText("");
    void change({ view, q: "" });
  };

  /** Show accepted writes at once, then read the page and its counters again. */
  const reconcile = (writes: readonly GenreWrite[]): Promise<void> => {
    setItems((shown) => applyWrites(shown, writes));
    const view = writes.reduce(viewAfterWrite, queryRef.current.view);
    return view === queryRef.current.view ? load() : change({ view });
  };

  const loadMore = async () => {
    const requested = queryRef.current;
    setLoadingMore(true);
    try {
      const page = await browserApi.genres.browse(
        browseQuery(requested.view, requested.libraryId, requested.q, browse.page + 1),
      );
      if (queryRef.current !== requested) return;
      setBrowse(page);
      setItems((shown) => mergeFreshPage(shown, page.items));
    } catch (error) {
      toast(browserErrorMessage(error, t("common.error")), "error");
    } finally {
      setLoadingMore(false);
    }
  };

  useEffect(
    () => () => {
      requestRef.current?.abort();
      clearTimeout(searchTimer.current);
    },
    [],
  );

  return {
    view: query.view,
    libraryId: query.libraryId,
    search,
    total: browse.total,
    facets: browse.facets,
    hasMore: browse.page * browse.limit < browse.total,
    items,
    loading,
    loadingMore,
    showView,
    setLibrary: (libraryId: string) => void change({ libraryId }),
    setSearch,
    reconcile,
    loadMore,
  };
}
