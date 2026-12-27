"use client";

import { useState, useSyncExternalStore } from "react";

export type SeriesView = "list" | "grid";

const SERIES_VIEW_KEY = "stripstream:reading-overview:series-view";

/** Series view mode, persisted in localStorage across sessions. */
function readStoredSeriesView(): SeriesView {
  if (typeof window === "undefined") return "list";
  try {
    const stored = window.localStorage.getItem(SERIES_VIEW_KEY);
    if (stored === "list" || stored === "grid") return stored;
  } catch {
    // localStorage unavailable (private mode, blocked storage) — keep default
  }
  return "list";
}

function createSeriesViewStore() {
  const listeners = new Set<() => void>();
  let pending: SeriesView | null = null;

  return {
    subscribe(onChange: () => void) {
      listeners.add(onChange);
      const onStorage = (event: StorageEvent) => {
        if (event.key !== SERIES_VIEW_KEY && event.key !== null) return;
        pending = null;
        onChange();
      };
      window.addEventListener("storage", onStorage);
      return () => {
        listeners.delete(onChange);
        window.removeEventListener("storage", onStorage);
      };
    },
    getSnapshot(): SeriesView {
      return pending ?? readStoredSeriesView();
    },
    set(next: SeriesView) {
      pending = next;
      try {
        window.localStorage.setItem(SERIES_VIEW_KEY, next);
      } catch {
        // keep the in-memory value so the toggle still works
      }
      for (const listener of listeners) listener();
    },
  };
}

export function useSeriesView(): [SeriesView, (view: SeriesView) => void] {
  const [store] = useState(createSeriesViewStore);
  // The server snapshot stays "list" so the RSC markup hydrates unchanged;
  // the persisted choice is applied right after hydration.
  const view = useSyncExternalStore(store.subscribe, store.getSnapshot, () => "list" as const);

  return [view, store.set];
}
