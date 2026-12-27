"use client";

import { useState } from "react";

import { Button, Icon, SearchInput, toast } from "@/app/components/ui";
import type { LibraryDto } from "@/lib/api";
import {
  browserApi,
  browserErrorMessage,
  type GenreBrowsePage,
  type GenreSuggestion,
} from "@/lib/api/browser";
import { batchSubject, type GenreWrite } from "@/lib/genres/actions";
import { pruneAppliedSuggestions, suggestionsWrites } from "@/lib/genres/suggestions";
import type { GenreView } from "@/lib/genres/browse";
import { useTranslation } from "@/lib/i18n/context";
import { GenreHeading, ViewHeading } from "./GenreHeading";
import { GenreList } from "./GenreList";
import { GenreSeriesRow } from "./GenreSeriesRow";
import { SelectionBar } from "./SelectionBar";
import { useGenreActions } from "./useGenreActions";
import { useGenreBrowse } from "./useGenreBrowse";

/** `POST /genres/ai-suggest` accepts 1 to 25 series. */
const AI_MAX_SERIES = 25;

interface GenresClientProps {
  /** Server-loaded first view (series without genre, every library). */
  initialBrowse: GenreBrowsePage;
  libraries: LibraryDto[];
}

export function GenresClient({ initialBrowse, libraries }: GenresClientProps) {
  const { t } = useTranslation();
  const { busy, run, runAll } = useGenreActions();
  const list = useGenreBrowse(initialBrowse);
  const { view, items, facets } = list;
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
  const [suggestions, setSuggestions] = useState<GenreSuggestion[]>([]);
  /** Series the AI already looked at: the next run moves on to the following ones. */
  const [asked, setAsked] = useState<ReadonlySet<string>>(new Set());
  const [aiLoading, setAiLoading] = useState(false);

  const genreNames = facets.genres.map((genre) => genre.name);
  const libraryNames = new Map(libraries.map((library) => [library.id, library.name]));
  // Only what is on screen counts: a hidden row must never be written to.
  const selectedIds = items.filter((item) => checked.has(item.series_id)).map((item) => item.series_id);
  const shownIds = new Set(items.map((item) => item.series_id));
  const shownSuggestions = suggestions.filter((suggestion) => shownIds.has(suggestion.series_id));
  const pendingWrites = suggestionsWrites(shownSuggestions);

  const showView = (next: GenreView) => {
    setChecked(new Set());
    list.showView(next);
  };

  const toggle = (seriesId: string) =>
    setChecked((current) => {
      const next = new Set(current);
      if (!next.delete(seriesId)) next.add(seriesId);
      return next;
    });

  /** The row shows its own result, so only bulk writes and genre-wide ones are confirmed by a toast. */
  const write = (action: GenreWrite, success?: string) =>
    run(action, async () => {
      setSuggestions((current) => pruneAppliedSuggestions(current, [action]));
      await list.reconcile([action]);
      if (success) toast(success);
    });

  const rename = async (from: string, typed: string) => {
    const to = typed.trim();
    if (!to || to === from) return true;
    return write({ type: "rename", from, to }, t("genres.renameSuccess"));
  };

  const remove = (name: string) => {
    if (confirm(t("genres.deleteConfirm"))) void write({ type: "delete", name }, t("genres.deleteSuccess"));
  };

  const assignToSelection = (genre: string) =>
    write(
      { type: "assign", genre, seriesIds: selectedIds },
      t("genres.assignSuccess", {
        count: String(selectedIds.length),
        plural: selectedIds.length !== 1 ? "s" : "",
      }),
    );

  const suggest = async (seriesIds: string[]) => {
    setAiLoading(true);
    try {
      const { suggestions: received = [] } = await browserApi.genres.aiSuggest(seriesIds);
      setSuggestions((current) => [
        ...current.filter((suggestion) => !seriesIds.includes(suggestion.series_id)),
        ...received,
      ]);
      setAsked((current) => new Set([...current, ...seriesIds]));
      if (received.length === 0) toast(t("genres.aiNoSuggestions"), "info");
    } catch (error) {
      toast(browserErrorMessage(error, t("genres.aiError")), "error");
    } finally {
      setAiLoading(false);
    }
  };

  const suggestForUntagged = () => {
    const untagged = items.filter((item) => item.genres.length === 0).map((item) => item.series_id);
    const next = untagged.filter((seriesId) => !asked.has(seriesId));
    void suggest((next.length > 0 ? next : untagged).slice(0, AI_MAX_SERIES));
  };

  const acceptAll = () =>
    void runAll(pendingWrites, async (outcome) => {
      setSuggestions((current) => pruneAppliedSuggestions(current, outcome.succeeded));
      await list.reconcile(outcome.succeeded);
      if (outcome.ok) toast(t("genres.aiApplied"));
    });

  const acceptButton = pendingWrites.length > 0 && (
    <Button type="button" size="sm" disabled={busy(batchSubject())} onClick={acceptAll}>
      {t("genres.acceptAll", { count: String(pendingWrites.length), plural: pendingWrites.length !== 1 ? "s" : "" })}
    </Button>
  );
  const emptyMessage = list.search.trim()
    ? "genres.noMatch"
    : view.kind === "untagged"
      ? "genres.noUntagged"
      : "genres.noSeries";

  return (
    <div className="grid items-start gap-x-8 gap-y-5 md:grid-cols-[200px_minmax(0,1fr)]">
      <GenreList view={view} facets={facets} onSelect={showView} />

      <section className="min-w-0" aria-busy={list.loading}>
        {view.kind === "genre" ? (
          <>
            <GenreHeading
              key={view.name}
              genre={view.name}
              total={list.total}
              busy={busy(view.name)}
              onRename={(name) => rename(view.name, name)}
              onDelete={() => remove(view.name)}
            />
            {acceptButton && <div className="mb-4">{acceptButton}</div>}
          </>
        ) : (
          <ViewHeading
            title={view.kind === "untagged" ? t("genres.untagged") : t("genres.allSeries")}
            total={list.total}
          >
            {view.kind === "untagged" && items.some((item) => item.genres.length === 0) && (
              <Button type="button" variant="outline" size="sm" disabled={aiLoading} onClick={suggestForUntagged}>
                {aiLoading ? t("genres.aiLoading") : t("genres.aiSuggest")}
              </Button>
            )}
            {acceptButton}
          </ViewHeading>
        )}

        <div className="mb-2 flex flex-wrap gap-2">
          <div className="min-w-0 flex-1 basis-56">
            <SearchInput
              type="search"
              value={list.search}
              onChange={(event) => list.setSearch(event.target.value)}
              placeholder={t("genres.searchSeries")}
              aria-label={t("genres.searchSeries")}
              icon={<Icon name="search" size="sm" />}
              className="h-9"
            />
          </div>
          {libraries.length > 1 && (
            <select
              aria-label={t("books.library")}
              value={list.libraryId}
              onChange={(event) => list.setLibrary(event.target.value)}
              className="h-9 max-w-full rounded-md border border-input bg-background px-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <option value="">{t("books.allLibraries")}</option>
              {libraries.map((library) => (
                <option key={library.id} value={library.id}>
                  {library.name}
                </option>
              ))}
            </select>
          )}
        </div>

        {items.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted-foreground">{t(emptyMessage)}</p>
        ) : (
          <>
            <label className="flex w-fit cursor-pointer items-center gap-3.5 py-2 text-sm text-muted-foreground">
              <input
                type="checkbox"
                checked={selectedIds.length === items.length}
                ref={(node) => {
                  if (node) node.indeterminate = selectedIds.length > 0 && selectedIds.length < items.length;
                }}
                onChange={() => setChecked(selectedIds.length === items.length ? new Set() : shownIds)}
                className="h-[18px] w-[18px] cursor-pointer accent-primary"
              />
              {t("genres.selectAll")}
            </label>
            <ul className={`border-t border-border transition-opacity ${list.loading ? "opacity-60" : ""}`}>
              {items.map((item) => (
                <GenreSeriesRow
                  key={item.series_id}
                  series={item}
                  libraryName={libraryNames.get(item.library_id)}
                  genres={genreNames}
                  suggestion={suggestions.find((suggestion) => suggestion.series_id === item.series_id)}
                  selected={checked.has(item.series_id)}
                  onToggle={() => toggle(item.series_id)}
                  busy={busy}
                  onWrite={(action) => void write(action)}
                  onDismiss={() =>
                    setSuggestions((current) => current.filter((s) => s.series_id !== item.series_id))
                  }
                />
              ))}
            </ul>
          </>
        )}

        {list.hasMore && (
          <div className="mt-4 flex justify-center">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={list.loadingMore}
              onClick={() => void list.loadMore()}
            >
              {t("genres.loadMore")}
            </Button>
          </div>
        )}

        {selectedIds.length > 0 && (
          <SelectionBar
            count={selectedIds.length}
            genres={genreNames}
            busy={busy}
            onAssign={assignToSelection}
            aiLoading={aiLoading}
            onSuggest={selectedIds.length <= AI_MAX_SERIES ? () => void suggest(selectedIds) : undefined}
            onClear={() => setChecked(new Set())}
          />
        )}
      </section>
    </div>
  );
}
