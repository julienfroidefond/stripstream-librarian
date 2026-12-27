"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { toast } from "@/app/components/ui";
import type { SeriesDto } from "@/lib/api";
import { browserErrorMessage } from "@/lib/api/browser";
import { mergeFreshPage } from "@/lib/genres/browse";
import { useTranslation } from "@/lib/i18n/context";

export interface BrowseRequest<View> {
  readonly view: View;
  readonly libraryId: string;
  readonly q: string;
  readonly page: number;
}

interface BrowsePage {
  items: SeriesDto[];
  total: number;
  page: number;
  limit: number;
}

type Query<View> = Omit<BrowseRequest<View>, "page">;

const SEARCH_DEBOUNCE_MS = 300;

/**
 * Read side of a "one view at a time" series page (genres, ages; ADR 0028): one
 * query, its visible rows and its facets. `fetchPage` must be a stable function.
 */
export function useBrowseList<View, Page extends BrowsePage>(
  initial: Page,
  initialView: View,
  fetchPage: (request: BrowseRequest<View>, signal?: AbortSignal) => Promise<Page>,
) {
  const { t } = useTranslation();
  const [query, setQuery] = useState<Query<View>>({ view: initialView, libraryId: "", q: "" });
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
      const page = await fetchPage({ ...requested, page: 1 }, controller.signal);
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
  }, [fetchPage, t]);

  const change = useCallback(
    (patch: Partial<Query<View>>) => {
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

  const showView = (view: View) => {
    setSearchText("");
    void change({ view, q: "" });
  };

  /**
   * Show accepted writes at once, then read the page and its counters again.
   * `nextView` moves the page along with the write (a renamed genre).
   */
  const reconcile = (
    apply: (shown: SeriesDto[]) => SeriesDto[],
    nextView: (view: View) => View = (view) => view,
  ): Promise<void> => {
    setItems(apply);
    const view = nextView(queryRef.current.view);
    return view === queryRef.current.view ? load() : change({ view });
  };

  const loadMore = async () => {
    const requested = queryRef.current;
    setLoadingMore(true);
    try {
      const page = await fetchPage({ ...requested, page: browse.page + 1 });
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
    browse,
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
