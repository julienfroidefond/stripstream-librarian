"use client";

import { useState, useCallback, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import Image from "next/image";
import Link from "next/link";
import { getBookCoverUrl } from "@/lib/api";
import type { SeriesDto, LibraryDto } from "@/lib/api";
import {
  browserApi,
  browserErrorMessage,
  type GenreBrowsePage,
  type GenreCover,
  type GenreSuggestion,
} from "@/lib/api/browser";
import {
  ALL_SERIES,
  UNTAGGED_SERIES,
  browseQuery,
  isAllSeries,
  removeGenreFromSelection,
  renameGenreInSelection,
  toggleGenre,
  type GenreFilterMode,
  type GenreSelection,
} from "@/lib/genres/browse";
import { batchSubject, minAgeSubject } from "@/lib/genres/actions";
import {
  pruneAppliedSuggestions,
  suggestionsWrites,
} from "@/lib/genres/suggestions";
import { matchesSearchText } from "@/lib/utils/search";
import { useTranslation } from "@/lib/i18n/context";
import { JacketGrid } from "@/app/components/motion/JacketGrid";
import { toast } from "@/app/components/ui";
import { LibraryMultiBadgeSelector } from "../jobs/components/LibraryBadgeSelector";
import { useGenreActions } from "./useGenreActions";

type Props = {
  /** Server-loaded first view (untagged series, every library). */
  initialBrowse: GenreBrowsePage;
  libraries: LibraryDto[];
};

type SeriesView = "cards" | "table";
type AiSuggestion = GenreSuggestion;
type CoverSource = Pick<GenreCover, "name" | "first_book_id" | "first_book_updated_at" | "cover_url">;

function SeriesCoverImage({ series }: { series: CoverSource }) {
  if (series.first_book_id) {
    return (
      <Image
        src={getBookCoverUrl(series.first_book_id, series.first_book_updated_at)}
        alt={series.name}
        fill
        className="object-cover"
        sizes="80px"
      />
    );
  }
  if (series.cover_url) {
    return (
      /* eslint-disable-next-line @next/next/no-img-element */
      <img src={series.cover_url} alt={series.name} className="w-full h-full object-cover" />
    );
  }
  return null;
}

function GenreSeriesModal({
  genre,
  onClose,
  onRename,
  onDelete,
  busy,
}: {
  genre: string;
  onClose: () => void;
  onRename: (newName: string) => Promise<boolean>;
  onDelete: () => Promise<boolean>;
  busy: boolean;
}) {
  const { t } = useTranslation();
  const [series, setSeries] = useState<SeriesDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [total, setTotal] = useState(0);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(genre);

  useEffect(() => {
    let active = true;
    browserApi.genres
      .browse({ genres: [genre], limit: 200 })
      .then(data => { if (!active) return; setSeries(data.items); setTotal(data.total); })
      .catch(() => { if (active) setSeries([]); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [genre]);

  const saveRename = async () => {
    if (await onRename(name)) setEditing(false);
  };

  const deleteGenre = async () => {
    if (await onDelete()) onClose();
  };

  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onClose]);

  return createPortal(
    <>
      <div className="fixed inset-0 z-40 bg-black/50 backdrop-blur-sm pointer-events-none" />
      <div
        className="fixed inset-0 z-50 flex items-center justify-center p-4"
        onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
      >
        <div
          data-testid="modal-panel"
          className="pointer-events-auto w-full max-w-lg max-h-[80vh] bg-background rounded-2xl border border-border shadow-2xl flex flex-col"
          onClick={(event) => event.stopPropagation()}
        >
          <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-border shrink-0">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              {editing ? (
                <input
                  className="h-9 min-w-0 flex-1 rounded-lg border border-primary/50 bg-background px-3 text-sm font-semibold text-foreground outline-none focus:ring-2 focus:ring-primary/30"
                  value={name}
                  autoFocus
                  onChange={e => setName(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === "Enter") void saveRename();
                    if (e.key === "Escape") { setName(genre); setEditing(false); }
                  }}
                />
              ) : (
                <span className="truncate text-lg font-semibold text-foreground">{genre}</span>
              )}
              {!loading && (
                <span className="text-sm text-muted-foreground shrink-0">
                  {t("genres.seriesCount", { count: String(total), plural: total !== 1 ? "s" : "" })}
                </span>
              )}
            </div>
            {editing ? (
              <>
                <button onClick={() => void saveRename()} disabled={busy} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50" title={t("common.save")}>
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" /></svg>
                </button>
                <button onClick={() => { setName(genre); setEditing(false); }} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground" title={t("common.cancel")}>
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                </button>
              </>
            ) : (
              <>
                <button onClick={() => setEditing(true)} disabled={busy} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50" title={t("genres.rename")}>
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 20h9M16.5 3.5a2.121 2.121 0 013 3L7 19l-4 1 1-4L16.5 3.5z" /></svg>
                </button>
                <button onClick={() => void deleteGenre()} disabled={busy} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-destructive/10 hover:text-destructive disabled:opacity-50" title={t("genres.delete")}>
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1 1v3M4 7h16" /></svg>
                </button>
              </>
            )}
            <button onClick={onClose} className="ml-3 shrink-0 p-1.5 rounded-lg hover:bg-muted transition-colors text-muted-foreground hover:text-foreground">
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-5">
            {loading ? (
              <div className="flex items-center justify-center py-16 text-muted-foreground text-sm">{t("common.loading")}</div>
            ) : series.length === 0 ? (
              <div className="flex items-center justify-center py-16 text-muted-foreground text-sm">{t("genres.noGenres")}</div>
            ) : (
              <div className="space-y-1">
                {series.map(s => (
                  <Link key={s.series_id} href={`/series/${s.series_id}`} onClick={onClose}
                    className="flex items-center gap-3 p-2 rounded-xl hover:bg-muted/60 transition-colors group">
                    <div className="w-10 h-14 relative rounded-lg overflow-hidden bg-muted shrink-0">
                      <SeriesCoverImage series={s} />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="font-medium text-sm truncate group-hover:text-primary transition-colors">{s.name}</p>
                      <p className="text-xs text-muted-foreground">{s.book_count} {t("dashboard.books").toLowerCase()}</p>
                    </div>
                    <svg className="w-4 h-4 text-muted-foreground shrink-0 opacity-0 group-hover:opacity-100 transition-opacity" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                    </svg>
                  </Link>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </>,
    document.body
  );
}

export function GenresClient({ initialBrowse, libraries }: Props) {
  const { t } = useTranslation();
  const { busy, run, runAll } = useGenreActions();
  const [activeGenreModal, setActiveGenreModal] = useState<string | null>(null);
  const [genreFilter, setGenreFilter] = useState("");

  // One server query drives the list, its total and the facets (ADR 0028).
  const [selection, setSelection] = useState<GenreSelection>(UNTAGGED_SERIES);
  const [genreFilterMode, setGenreFilterMode] = useState<GenreFilterMode>("include");
  const [libraryFilter, setLibraryFilter] = useState<string[]>([]);
  const [browse, setBrowse] = useState<GenreBrowsePage>(initialBrowse);
  const [seriesList, setSeriesList] = useState<SeriesDto[]>(initialBrowse.items);
  const [seriesLoading, setSeriesLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [seriesSearch, setSeriesSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [seriesView, setSeriesView] = useState<SeriesView>("cards");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [assignInput, setAssignInput] = useState("");
  const [aiSuggestions, setAiSuggestions] = useState<AiSuggestion[]>([]);
  const [aiLoading, setAiLoading] = useState(false);
  const filterRef = useRef<HTMLDivElement>(null);
  const didFetchRef = useRef(false);
  const requestRef = useRef<AbortController | null>(null);
  /** Selection already loaded by a write's aftermath; the effect below skips it. */
  const writtenSelectionRef = useRef<GenreSelection | null>(null);
  /** Latest committed query; a write's late reload must not use a stale closure. */
  const queryRef = useRef({ selection, libraryFilter, debouncedSearch });
  useEffect(() => {
    queryRef.current = { selection, libraryFilter, debouncedSearch };
  }, [selection, libraryFilter, debouncedSearch]);

  const genres = browse.facets.genres;

  /** Reloads page 1 for a selection; a newer request aborts the previous one. */
  const loadSeries = useCallback(async (next: GenreSelection, libraryIds: string[], q: string) => {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setSeriesLoading(true);
    setSelected(new Set());
    try {
      const page = await browserApi.genres.browse(browseQuery(next, libraryIds, q), controller.signal);
      if (controller.signal.aborted) return;
      setBrowse(page);
      setSeriesList(page.items);
    } catch (error) {
      if (controller.signal.aborted) return;
      toast(browserErrorMessage(error, t("common.error")), "error");
    } finally {
      if (requestRef.current === controller) setSeriesLoading(false);
    }
  }, [t]);

  const reload = () => {
    const query = queryRef.current;
    return loadSeries(query.selection, query.libraryFilter, query.debouncedSearch);
  };

  /**
   * After a genre write: apply the new selection and reload it here, or reload
   * the current selection as is. Either path is awaited by the write's
   * aftermath, so `busy` covers the reconciliation too.
   */
  const refreshWith = async (transform: (current: GenreSelection) => GenreSelection) => {
    const current = queryRef.current.selection;
    const next = transform(current);
    const changed =
      next.genres.join("\u0000") !== current.genres.join("\u0000") ||
      next.exclude.join("\u0000") !== current.exclude.join("\u0000");
    if (changed) {
      queryRef.current = { ...queryRef.current, selection: next };
      // The selection effect would load this selection too; mark it so the
      // write's await covers the request instead of racing a second one.
      writtenSelectionRef.current = next;
      setSelection(next);
      await loadSeries(next, queryRef.current.libraryFilter, queryRef.current.debouncedSearch);
    } else {
      await reload();
    }
  };

  const loadMore = async () => {
    setLoadingMore(true);
    try {
      const page = await browserApi.genres.browse(browseQuery(selection, libraryFilter, debouncedSearch, browse.page + 1));
      setBrowse(page);
      setSeriesList(prev => [...prev, ...page.items.filter(item => !prev.some(s => s.series_id === item.series_id))]);
    } catch (error) {
      toast(browserErrorMessage(error, t("common.error")), "error");
    } finally {
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    const handle = setTimeout(() => setDebouncedSearch(seriesSearch.trim()), 300);
    return () => clearTimeout(handle);
  }, [seriesSearch]);

  // Skip the mount run: the server component already provided the initial page.
  useEffect(() => {
    if (!didFetchRef.current) {
      didFetchRef.current = true;
      return;
    }
    if (writtenSelectionRef.current === selection) {
      writtenSelectionRef.current = null;
      return;
    }
    void loadSeries(selection, libraryFilter, debouncedSearch);
  }, [selection, libraryFilter, debouncedSearch, loadSeries]);

  useEffect(() => () => requestRef.current?.abort(), []);

  const handleFilterChange = (next: GenreSelection) => {
    setSelection(next);
    setSeriesSearch("");
    setDebouncedSearch("");
    filterRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  };

  const toggleGenreFilter = (genre: string) => {
    handleFilterChange(toggleGenre(selection, genre, genreFilterMode));
  };

  const handleLibraryChange = (libraryIds: string[]) => {
    setLibraryFilter(libraryIds);
  };

  const handleRename = async (oldName: string, requestedName: string) => {
    const newName = requestedName.trim();
    if (!newName || newName === oldName) return true;
    return run({ type: "rename", from: oldName, to: newName }, async () => {
      await refreshWith(current => renameGenreInSelection(current, oldName, newName));
      toast(t("genres.renameSuccess"));
    });
  };

  const handleDelete = async (name: string) => {
    if (!confirm(t("genres.deleteConfirm"))) return false;
    return run({ type: "delete", name }, async () => {
      // Always refetch: deleting a genre adds its series back to the untagged
      // view, and removing an active filter changes the list.
      await refreshWith(current => removeGenreFromSelection(current, name));
      toast(t("genres.deleteSuccess"));
    });
  };

  const handleAssign = async () => {
    const genre = assignInput.trim();
    if (!genre || selected.size === 0) return;
    const seriesIds = Array.from(selected);
    await run({ type: "assign", genre, seriesIds }, async () => {
      setAssignInput("");
      await reload();
      toast(
        t("genres.assignSuccess", {
          count: String(seriesIds.length),
          plural: seriesIds.length !== 1 ? "s" : "",
        }),
      );
    });
  };

  const handleAiSuggest = async () => {
    if (selected.size === 0) return;
    setAiLoading(true);
    try {
      const data = await browserApi.genres.aiSuggest(Array.from(selected));
      setAiSuggestions(data.suggestions ?? []);
      if ((data.suggestions ?? []).length === 0) toast(t("genres.aiNoSuggestions"), "info");
    } catch (error) {
      toast(browserErrorMessage(error, t("genres.aiError")), "error");
    } finally {
      setAiLoading(false);
    }
  };

  const handleApplyAiTag = async (seriesId: string, genre: string) => {
    const write = { type: "applySuggestion", genre, seriesId } as const;
    await run(write, async () => {
      setAiSuggestions(prev => pruneAppliedSuggestions(prev, [write]));
      await reload();
      toast(t("genres.assignSuccess", { count: "1", plural: "" }));
    });
  };

  const handleApplyAiAge = async (seriesId: string, minAge: number) => {
    const write = { type: "applyAgeSuggestion", seriesId, minAge } as const;
    await run(write, async () => {
      setAiSuggestions(prev => pruneAppliedSuggestions(prev, [write]));
      await reload();
      toast(t("genres.aiAgeSuccess"));
    });
  };

  /**
   * Save every suggestion of one card or every card in one batch. Only writes
   * the server accepted are pruned; on a partial failure the rejected tags and
   * age stay visible for retry and the store reports the single error toast.
   */
  const saveAiSuggestions = async (suggestions: readonly AiSuggestion[]) => {
    const writes = suggestionsWrites(suggestions);
    if (writes.length === 0) return;
    await runAll(writes, async outcome => {
      setAiSuggestions(prev => pruneAppliedSuggestions(prev, outcome.succeeded));
      await reload();
      if (outcome.ok) toast(t("genres.aiApplied"));
    });
  };

  const toggleSelect = (id: string) => {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const displayedSeries = seriesList;

  const allSelected = displayedSeries.length > 0 && displayedSeries.every(s => selected.has(s.series_id));

  const toggleAll = () => {
    if (allSelected) {
      setSelected(prev => {
        const next = new Set(prev);
        displayedSeries.forEach(s => next.delete(s.series_id));
        return next;
      });
    } else {
      setSelected(prev => {
        const next = new Set(prev);
        displayedSeries.forEach(s => next.add(s.series_id));
        return next;
      });
    }
  };

  const filteredGenres = (genreFilter
    ? genres.filter(g => matchesSearchText(g.name, genreFilter))
    : [...genres]
  ).sort((a, b) => b.series_count - a.series_count);
  // Stats (library scope of the facets)
  const totalSeries = browse.facets.total;
  const untaggedCount = browse.facets.untagged;
  const tagged = totalSeries > 0 ? totalSeries - untaggedCount : 0;
  const pct = totalSeries > 0 ? Math.round((tagged / totalSeries) * 100) : 0;
  const topGenre = [...genres].sort((a, b) => b.series_count - a.series_count)[0];
  const hasMore = seriesList.length < browse.total;

  return (
    <div className="space-y-6">
      {/* Genre detail modal */}
      {activeGenreModal && (
        <GenreSeriesModal
          key={activeGenreModal}
          genre={activeGenreModal}
          busy={busy(activeGenreModal)}
          onClose={() => setActiveGenreModal(null)}
          onRename={async newName => {
            const renamed = await handleRename(activeGenreModal, newName);
            if (renamed) setActiveGenreModal(newName.trim());
            return renamed;
          }}
          onDelete={() => handleDelete(activeGenreModal)}
        />
      )}

      <section className="overflow-hidden rounded-3xl border border-border bg-card">
        <div className="flex flex-col gap-5 p-5 sm:p-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0">
            <p className="text-sm font-medium text-muted-foreground">{t("genres.taggedSeries")}</p>
            <div className="mt-1 flex items-baseline gap-2">
              <p className="text-3xl font-semibold tracking-tight">{tagged}</p>
              <p className="text-sm text-muted-foreground">/ {totalSeries}</p>
            </div>
            <div className="mt-3 h-2 w-full max-w-sm overflow-hidden rounded-full bg-muted">
              <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${pct}%` }} />
            </div>
          </div>
          <dl className="grid grid-cols-3 divide-x divide-border rounded-2xl border border-border bg-muted/30 text-center">
            <div className="px-4 py-3">
              <dt className="text-xs text-muted-foreground">{t("genres.tagRate")}</dt>
              <dd className="mt-1 text-lg font-semibold">{pct}%</dd>
            </div>
            <div className="px-4 py-3">
              <dt className="text-xs text-muted-foreground">{t("genres.allGenres")}</dt>
              <dd className="mt-1 text-lg font-semibold">{genres.length}</dd>
            </div>
            <div className="min-w-0 px-4 py-3">
              <dt className="text-xs text-muted-foreground">{t("genres.topGenre")}</dt>
              <dd className="mt-1 truncate text-lg font-semibold">{topGenre?.name ?? "—"}</dd>
            </div>
          </dl>
        </div>
      </section>

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(18rem,0.8fr)_minmax(0,2fr)]">
      {/* ── Genre library ───────────────────────────────────────────── */}
      <section className="rounded-3xl border border-border bg-card p-4 sm:p-5 xl:sticky xl:top-6">
        <div className="mb-4 flex flex-col gap-3">
          <h2 className="text-base font-semibold shrink-0">
            {t("genres.allGenres")} <span className="text-muted-foreground font-normal text-base">({genres.length})</span>
          </h2>
          {genres.length > 8 && (
            <input
              type="text"
              className="h-9 w-full rounded-xl border border-border bg-background px-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary"
              placeholder={t("common.search") + "…"}
              value={genreFilter}
              onChange={e => setGenreFilter(e.target.value)}
            />
          )}
        </div>
        {genres.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t("genres.noGenres")}</p>
        ) : (
          <div className="grid max-h-[calc(100vh-18rem)] grid-cols-2 gap-2 overflow-y-auto pr-1 md:grid-cols-4 xl:grid-cols-2">
            {filteredGenres.map(g => {
              return (
                <div key={g.name} className="group relative min-h-[60px] rounded-lg bg-muted/50 p-2 transition-colors hover:bg-muted">
                  <button onClick={() => setActiveGenreModal(g.name)} className="absolute left-2 top-2 block h-11 w-8 overflow-hidden rounded-md bg-background focus:outline-none">
                    <div className="relative h-full w-full">
                      {g.cover ? (
                        <SeriesCoverImage series={g.cover} />
                      ) : (
                        <div className="absolute inset-0 flex items-center justify-center text-muted-foreground/25">
                          <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1} d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" />
                          </svg>
                        </div>
                      )}
                    </div>
                  </button>

                  <div className="min-h-11 min-w-0 py-0.5 pl-11 pr-1">
                    <div className="flex h-full flex-col justify-between gap-1">
                        <button
                          onClick={() => setActiveGenreModal(g.name)}
                          className="min-w-0 text-left text-sm font-semibold leading-tight text-foreground transition-colors hover:text-primary line-clamp-2"
                        >
                          {g.name}
                        </button>
                        <div className="flex items-center gap-2">
                          <span className="text-xs text-muted-foreground">
                            {t("genres.seriesCount", { count: String(g.series_count), plural: g.series_count !== 1 ? "s" : "" })}
                          </span>
                          <div className="hidden">
                            <button
                              onClick={() => setActiveGenreModal(g.name)}
                              disabled={busy(g.name)}
                              title={t("genres.rename")}
                              className="rounded-md bg-background/90 p-1.5 text-muted-foreground shadow-sm transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
                            >
                              <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" /></svg>
                            </button>
                            <button
                              onClick={() => handleDelete(g.name)}
                              disabled={busy(g.name)}
                              title={t("genres.delete")}
                              className="rounded-md bg-background/90 p-1.5 text-muted-foreground shadow-sm transition-colors hover:bg-destructive/10 hover:text-destructive disabled:opacity-50"
                            >
                              <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                            </button>
                          </div>
                        </div>
                      </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* ── Assignment workspace ───────────────────────────────────── */}
      <section ref={filterRef} className="rounded-3xl border border-border bg-card p-4 sm:p-5">
        <div className="mb-5 flex flex-col gap-3 border-b border-border pb-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">{t("nav.genres")}</p>
            <h2 className="mt-1 text-xl font-semibold">{t("nav.series")}</h2>
          </div>
          {libraries.length > 1 && (
            <LibraryMultiBadgeSelector
              libraries={libraries}
              selectedIds={libraryFilter}
              onChange={handleLibraryChange}
            />
          )}
        </div>

        {/* Filter controls */}
        <div className="mb-5 rounded-2xl border border-border bg-muted/25 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-lg border border-border p-0.5">
            <button
              type="button"
              onClick={() => setGenreFilterMode("include")}
              className={`rounded-md px-2 py-1 text-xs font-medium transition-colors ${genreFilterMode === "include" ? "bg-success/15 text-success" : "text-muted-foreground hover:text-foreground"}`}
            >
              {t("genres.includeGenres")}
            </button>
            <button
              type="button"
              onClick={() => setGenreFilterMode("exclude")}
              className={`rounded-md px-2 py-1 text-xs font-medium transition-colors ${genreFilterMode === "exclude" ? "bg-destructive/10 text-destructive" : "text-muted-foreground hover:text-foreground"}`}
            >
              {t("genres.excludeGenres")}
            </button>
          </div>
          <button
            onClick={() => handleFilterChange(ALL_SERIES)}
            className={`px-3 py-1 rounded-full text-xs font-medium border transition-colors ${
              isAllSeries(selection)
                ? "bg-foreground text-background border-foreground"
                : "border-border text-muted-foreground hover:border-foreground/40 hover:text-foreground"
            }`}
          >
            {t("common.all")}
            <span className="ml-1.5 opacity-70">
              ({totalSeries})
            </span>
          </button>
          <button
            onClick={() => handleFilterChange(UNTAGGED_SERIES)}
            className={`px-3 py-1 rounded-full text-xs font-medium border transition-colors ${
              selection.untagged
                ? "bg-foreground text-background border-foreground"
                : "border-border text-muted-foreground hover:border-foreground/40 hover:text-foreground"
            }`}
          >
            {t("genres.untaggedSeries")}
            <span className="ml-1.5 opacity-70">
              ({untaggedCount})
            </span>
          </button>
          {[...genres].sort((a, b) => b.series_count - a.series_count).filter(g => g.series_count > 0).map(g => (
            <button
              key={g.name}
              onClick={() => toggleGenreFilter(g.name)}
              className={`px-3 py-1 rounded-full text-xs font-medium border transition-colors ${
                (genreFilterMode === "include" ? selection.genres.includes(g.name) : selection.exclude.includes(g.name))
                  ? genreFilterMode === "include" ? "bg-success/15 text-success border-success/40" : "bg-destructive/10 text-destructive border-destructive/40"
                  : "border-border text-muted-foreground hover:border-success/30 hover:text-foreground"
              }`}
            >
              {g.name}
              <span className="ml-1.5 opacity-70">
                ({g.series_count})
              </span>
            </button>
          ))}
        </div>
        </div>

        {/* Toolbar */}
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <input
            type="text"
            className="h-9 min-w-[180px] flex-1 rounded-xl border border-border bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
            placeholder={t("common.search") + "…"}
            value={seriesSearch}
            onChange={e => setSeriesSearch(e.target.value)}
          />
          <button onClick={toggleAll} className="h-9 rounded-xl px-3 text-xs font-medium text-primary hover:bg-primary/10 shrink-0">
            {allSelected ? t("genres.deselectAll") : t("genres.selectAll")}
          </button>
          <div className="flex items-center rounded-lg border border-border p-0.5">
            <button
              type="button"
              onClick={() => setSeriesView("cards")}
              title={t("genres.cardView")}
              aria-label={t("genres.cardView")}
              className={`rounded-md p-1.5 transition-colors ${seriesView === "cards" ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground"}`}
            >
              <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <rect x="3" y="3" width="7" height="7" rx="1" strokeWidth={2} />
                <rect x="14" y="3" width="7" height="7" rx="1" strokeWidth={2} />
                <rect x="3" y="14" width="7" height="7" rx="1" strokeWidth={2} />
                <rect x="14" y="14" width="7" height="7" rx="1" strokeWidth={2} />
              </svg>
            </button>
            <button
              type="button"
              onClick={() => setSeriesView("table")}
              title={t("genres.tableView")}
              aria-label={t("genres.tableView")}
              className={`rounded-md p-1.5 transition-colors ${seriesView === "table" ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground"}`}
            >
              <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
              </svg>
            </button>
          </div>
        </div>

        {selected.size > 0 && (
          <div className="mb-5 flex flex-wrap items-center gap-3 rounded-2xl border border-primary/25 bg-primary/5 p-3">
              <span className="rounded-lg bg-primary px-2.5 py-1 text-xs font-semibold text-primary-foreground shrink-0">{selected.size} sél.</span>
              <input
                type="text"
                className="h-9 min-w-[180px] flex-1 rounded-xl border border-border bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                placeholder={t("genres.assignGenrePlaceholder")}
                value={assignInput}
                onChange={e => setAssignInput(e.target.value)}
                onKeyDown={e => { if (e.key === "Enter") handleAssign(); }}
                list="genre-suggestions"
              />
              <datalist id="genre-suggestions">
                {genres.map(g => <option key={g.name} value={g.name} />)}
              </datalist>
              <button
                onClick={handleAssign}
                disabled={busy(assignInput.trim()) || !assignInput.trim()}
                className="h-9 rounded-xl bg-primary px-4 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50 transition-colors shrink-0"
              >
                {t("genres.assignButton", { count: String(selected.size), plural: selected.size !== 1 ? "s" : "" })}
              </button>
              <button
                onClick={handleAiSuggest}
                disabled={aiLoading || busy(batchSubject())}
                className="h-9 rounded-xl border border-highlight/40 bg-highlight/10 px-4 text-xs font-medium text-highlight hover:bg-highlight/20 disabled:opacity-50 transition-colors shrink-0"
              >
                {aiLoading ? t("common.loading") : t("genres.aiSuggestSelected", { count: String(selected.size), plural: selected.size !== 1 ? "s" : "" })}
              </button>
          </div>
        )}

        {aiSuggestions.length > 0 && (
          <div className="mb-5 rounded-2xl border border-highlight/30 bg-highlight/5 p-4">
            <div className="mb-3 flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-highlight">{t("genres.aiSuggestions")}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">{t("genres.aiSuggested")}</p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <span className="rounded-lg bg-highlight/10 px-2 py-1 text-xs font-medium text-highlight">{aiSuggestions.length}</span>
                <button
                  type="button"
                  onClick={() => void saveAiSuggestions(aiSuggestions)}
                  disabled={busy(batchSubject())}
                  className="h-8 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
                >
                  {busy(batchSubject()) ? t("genres.aiSaving") : t("genres.aiSaveAll")}
                </button>
              </div>
            </div>
            <div className="grid gap-2 md:grid-cols-2">
              {aiSuggestions.map(suggestion => {
                const minAge = suggestion.min_age;
                const ageLabel = minAge === null
                  ? ""
                  : minAge === 0
                    ? t("series.allAges")
                    : `${minAge}+`;
                return (
                  <div key={suggestion.series_id} className="rounded-xl border border-highlight/20 bg-background/60 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="min-w-0 truncate text-sm font-medium">{suggestion.name}</span>
                      <button
                        type="button"
                        onClick={() => void saveAiSuggestions([suggestion])}
                        disabled={busy(batchSubject())}
                        className="shrink-0 rounded-lg border border-border bg-background px-2 py-1 text-xs font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-50"
                      >
                        {t("genres.aiSaveSeries")}
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {suggestion.tags.map(tag => (
                        <button key={tag} onClick={() => handleApplyAiTag(suggestion.series_id, tag)} disabled={busy(tag)} className="mt-2 rounded-full border border-highlight/40 px-2.5 py-1 text-xs text-highlight hover:bg-highlight/20 disabled:opacity-50">
                          {tag} <span className="ml-1 opacity-70">+</span>
                        </button>
                      ))}
                      {minAge !== null && (
                        <button
                          key={`min-age-${minAge}`}
                          onClick={() => handleApplyAiAge(suggestion.series_id, minAge)}
                          disabled={busy(minAgeSubject(suggestion.series_id))}
                          title={t("genres.aiApplyAge", { age: ageLabel })}
                          className="mt-2 rounded-full border border-primary/40 bg-primary/10 px-2.5 py-1 text-xs text-primary hover:bg-primary/20 disabled:opacity-50"
                        >
                          {ageLabel} <span className="ml-1 opacity-70">+</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Series cover grid */}
        {seriesLoading ? (
          <div className="py-12 text-center text-muted-foreground text-sm">{t("common.loading")}</div>
        ) : displayedSeries.length === 0 ? (
          <div className="py-12 text-center text-muted-foreground text-sm">
            {selection.untagged ? t("genres.noUntagged") : t("common.noData")}
          </div>
        ) : seriesView === "cards" ? (
          <JacketGrid className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
            {displayedSeries.map(s => {
              const isSelected = selected.has(s.series_id);
              return (
                <div
                  key={s.series_id}
                  onClick={() => toggleSelect(s.series_id)}
                  className={`relative cursor-pointer rounded-xl overflow-hidden border-2 transition-all ${
                    isSelected
                      ? "border-primary ring-2 ring-primary/30"
                      : "border-border hover:border-primary/40"
                  }`}
                >
                  <div className="aspect-[2/3] relative bg-muted">
                    <SeriesCoverImage series={s} />
                    {!s.first_book_id && !s.cover_url && (
                      <div className="absolute inset-0 flex items-center justify-center text-muted-foreground text-xs p-2 text-center">{s.name}</div>
                    )}
                    {isSelected && (
                      <div className="absolute inset-0 bg-primary/20 flex items-center justify-center">
                        <div className="w-6 h-6 rounded-full bg-primary flex items-center justify-center">
                          <svg className="w-4 h-4 text-primary-foreground" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
                          </svg>
                        </div>
                      </div>
                    )}
                  </div>
                  <div className="p-1.5">
                    <Link
                      href={`/series/${s.series_id}`}
                      onClick={e => e.stopPropagation()}
                      className="text-xs font-medium line-clamp-2 hover:text-primary transition-colors"
                    >
                      {s.name}
                    </Link>
                    {s.genres.length > 0 && (
                      <div className="mt-1 flex flex-wrap gap-1">
                        {s.genres.map(genre => (
                          <span
                            key={genre}
                            className="rounded-full bg-success/10 px-1.5 py-0.5 text-3xs leading-tight text-success"
                          >
                            {genre}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </JacketGrid>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full min-w-[620px] text-sm">
              <thead className="bg-muted/50 text-left text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="w-10 px-3 py-3">
                    <input
                      type="checkbox"
                      checked={allSelected}
                      onChange={toggleAll}
                      aria-label={allSelected ? t("genres.deselectAll") : t("genres.selectAll")}
                      className="h-4 w-4 accent-primary"
                    />
                  </th>
                  <th className="w-14 px-2 py-3" aria-label="" />
                  <th className="px-3 py-3">{t("nav.series")}</th>
                  <th className="px-3 py-3">{t("nav.genres")}</th>
                  <th className="px-3 py-3 text-right">{t("dashboard.books")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {displayedSeries.map(s => {
                  const isSelected = selected.has(s.series_id);
                  return (
                    <tr
                      key={s.series_id}
                      onClick={() => toggleSelect(s.series_id)}
                      className={`cursor-pointer transition-colors ${isSelected ? "bg-primary/10" : "hover:bg-muted/60"}`}
                    >
                      <td className="px-3 py-2">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onClick={e => e.stopPropagation()}
                          onChange={() => toggleSelect(s.series_id)}
                          aria-label={s.name}
                          className="h-4 w-4 accent-primary"
                        />
                      </td>
                      <td className="px-2 py-2">
                        <div className="relative h-12 w-9 overflow-hidden rounded-md bg-muted">
                          <SeriesCoverImage series={s} />
                        </div>
                      </td>
                      <td className="px-3 py-2 font-medium">
                        <Link href={`/series/${s.series_id}`} onClick={e => e.stopPropagation()} className="hover:text-primary transition-colors">
                          {s.name}
                        </Link>
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex flex-wrap gap-1">
                          {s.genres.map(genre => (
                            <span key={genre} className="rounded-full bg-success/10 px-1.5 py-0.5 text-xs text-success">
                              {genre}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-right text-muted-foreground">{s.book_count}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {!seriesLoading && hasMore && (
          <div className="mt-4 flex items-center justify-center gap-3 text-xs text-muted-foreground">
            <span>{seriesList.length} / {browse.total}</span>
            <button
              type="button"
              onClick={() => void loadMore()}
              disabled={loadingMore}
              className="h-9 rounded-xl border border-border px-4 font-medium text-foreground hover:bg-muted disabled:opacity-50"
            >
              {loadingMore ? t("common.loading") : t("genres.loadMore")}
            </button>
          </div>
        )}
      </section>
      </div>
    </div>
  );
}
