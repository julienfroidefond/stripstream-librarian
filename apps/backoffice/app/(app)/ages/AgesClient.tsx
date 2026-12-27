"use client";

import { useState } from "react";

import { AgePicker } from "@/app/components/AgePicker";
import { BrowseFilters, SelectAll, SelectionToolbar, ViewHeading } from "@/app/components/SeriesBrowse";
import { SideItemContent, SideSeparator, sideItemClass } from "@/app/components/SideList";
import { Button, toast } from "@/app/components/ui";
import { useBrowseList, type BrowseRequest } from "@/app/components/useBrowseList";
import type { AgeBrowsePage, AssignedAge, LibraryDto } from "@/lib/api";
import { browserApi, browserErrorMessage } from "@/lib/api/browser";
import {
  ALL_AGES_VIEW,
  UNRATED_VIEW,
  ageLabel,
  ageList,
  ageQuery,
  applyAges,
  sameAgeView,
  suggestionWrites,
  type AgeView,
  type AgeWrite,
} from "@/lib/ages/browse";
import { useTranslation } from "@/lib/i18n/context";
import { AgeSeriesRow } from "./AgeSeriesRow";
import { AI_MAX_SERIES, useAgeSuggestions } from "./useAgeSuggestions";

const fetchPage = ({ view, libraryId, q, page }: BrowseRequest<AgeView>, signal?: AbortSignal) =>
  browserApi.ages.browse(ageQuery(view, libraryId, q, page), signal);

interface AgesClientProps {
  /** Server-loaded first view (series without an age, every library). */
  initialBrowse: AgeBrowsePage;
  libraries: LibraryDto[];
}

export function AgesClient({ initialBrowse, libraries }: AgesClientProps) {
  const { t } = useTranslation();
  const list = useBrowseList<AgeView, AgeBrowsePage>(initialBrowse, UNRATED_VIEW, fetchPage);
  const { view, items } = list;
  const { facets } = list.browse;
  const ai = useAgeSuggestions();
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set());

  const libraryNames = new Map(libraries.map((library) => [library.id, library.name]));
  // Only what is on screen counts: a hidden row must never be written to.
  const shownIds = new Set(items.map((item) => item.series_id));
  const selectedIds = items.filter((item) => checked.has(item.series_id)).map((item) => item.series_id);
  const shownSuggestions = ai.suggestions.filter((suggestion) => shownIds.has(suggestion.series_id));
  const unrated = items.filter((item) => item.min_age === null).map((item) => item.series_id);

  const showView = (next: AgeView) => {
    setChecked(new Set());
    list.showView(next);
  };

  const toggle = (seriesId: string) =>
    setChecked((current) => {
      const next = new Set(current);
      if (!next.delete(seriesId)) next.add(seriesId);
      return next;
    });

  /** A single row shows its own result; `success` confirms what covers several. */
  const save = async (writes: readonly AgeWrite[], success?: string): Promise<boolean> => {
    const ids = writes.flatMap((write) => write.seriesIds);
    setSaving((current) => new Set([...current, ...ids]));
    const results = await Promise.allSettled(
      writes.map((write) => browserApi.ages.assign(write.seriesIds, write.age)),
    );
    const stored: AssignedAge[] = [];
    let raised = 0;
    let failure: PromiseRejectedResult | undefined;
    results.forEach((result, index) => {
      if (result.status === "rejected") {
        failure = result;
        return;
      }
      stored.push(...result.value);
      raised += result.value.filter((series) => series.min_age !== writes[index].age).length;
    });
    if (stored.length > 0) {
      ai.drop(stored.map((series) => series.series_id));
      await list.reconcile((shown) => applyAges(shown, stored));
    }
    setSaving((current) => new Set([...current].filter((id) => !ids.includes(id))));
    if (failure) toast(browserErrorMessage(failure.reason, t("ages.saveError")), "error");
    else if (raised > 0) toast(t("ages.raised", { count: String(raised) }), "info");
    else if (success) toast(success);
    return !failure;
  };

  const saveSelection = async (age: number | null) => {
    const success = t("ages.saved", { count: String(selectedIds.length), plural: selectedIds.length !== 1 ? "s" : "" });
    if (!(await save([{ age, seriesIds: selectedIds }], success))) return;
    // Series checked while the save was running stay checked.
    setChecked((current) => new Set([...current].filter((id) => !selectedIds.includes(id))));
  };

  const entry = (key: string, target: AgeView, label: string, count: number) => (
    <button
      key={key}
      type="button"
      aria-pressed={sameAgeView(view, target)}
      onClick={() => showView(target)}
      className={sideItemClass(sameAgeView(view, target))}
    >
      <SideItemContent label={label} count={count} />
    </button>
  );

  const viewTitle =
    view.kind === "age" ? ageLabel(view.age, t) : t(view.kind === "unrated" ? "ages.unrated" : "genres.allSeries");
  const emptyMessage = list.search.trim()
    ? "genres.noMatch"
    : view.kind === "unrated"
      ? "ages.noUnrated"
      : "genres.noSeries";

  return (
    <div className="grid items-start gap-x-8 gap-y-5 md:grid-cols-[200px_minmax(0,1fr)]">
      <nav
        aria-label={t("ages.title")}
        className="flex min-w-0 gap-1 overflow-x-auto pb-1 md:sticky md:top-20 md:flex-col md:gap-0.5 md:overflow-visible md:pb-0"
      >
        {entry("unrated", UNRATED_VIEW, t("ages.unrated"), facets.no_min_age)}
        {entry("all", ALL_AGES_VIEW, t("genres.allSeries"), facets.total)}
        <SideSeparator />
        {ageList(facets.ages).map(({ age, count }) => entry(`age:${age}`, { kind: "age", age }, ageLabel(age, t), count))}
      </nav>

      <section className="min-w-0" aria-busy={list.loading}>
        <ViewHeading title={viewTitle} total={list.total}>
          {unrated.length > 0 && (
            <Button type="button" variant="outline" size="sm" disabled={ai.loading} onClick={() => ai.suggestNext(unrated)}>
              {ai.loading ? t("genres.aiLoading") : t("genres.aiSuggest")}
            </Button>
          )}
          {shownSuggestions.length > 0 && (
            <Button
              type="button"
              size="sm"
              disabled={shownSuggestions.some((suggestion) => saving.has(suggestion.series_id))}
              onClick={() => void save(suggestionWrites(shownSuggestions), t("genres.aiApplied"))}
            >
              {t("genres.acceptAll", {
                count: String(shownSuggestions.length),
                plural: shownSuggestions.length !== 1 ? "s" : "",
              })}
            </Button>
          )}
        </ViewHeading>

        <BrowseFilters
          search={list.search}
          onSearch={list.setSearch}
          libraryId={list.libraryId}
          onLibrary={list.setLibrary}
          libraries={libraries}
        />

        {items.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted-foreground">{t(emptyMessage)}</p>
        ) : (
          <>
            <SelectAll
              selected={selectedIds.length}
              total={items.length}
              onChange={() => setChecked(selectedIds.length === items.length ? new Set() : shownIds)}
            />
            <ul className={`border-t border-border transition-opacity ${list.loading ? "opacity-60" : ""}`}>
              {items.map((item) => (
                <AgeSeriesRow
                  key={item.series_id}
                  series={item}
                  libraryName={libraryNames.get(item.library_id)}
                  suggestion={ai.suggestions.find((suggestion) => suggestion.series_id === item.series_id)}
                  selected={checked.has(item.series_id)}
                  onToggle={() => toggle(item.series_id)}
                  saving={saving.has(item.series_id)}
                  onPick={(age) => void save([{ age, seriesIds: [item.series_id] }])}
                  onDismiss={() => ai.drop([item.series_id])}
                />
              ))}
            </ul>
          </>
        )}

        {list.hasMore && (
          <div className="mt-4 flex justify-center">
            <Button type="button" variant="outline" size="sm" disabled={list.loadingMore} onClick={() => void list.loadMore()}>
              {t("genres.loadMore")}
            </Button>
          </div>
        )}

        {selectedIds.length > 0 && (
          <SelectionToolbar count={selectedIds.length} onClear={() => setChecked(new Set())}>
            <AgePicker
              label={t("ages.forSelection")}
              value={null}
              disabled={selectedIds.some((id) => saving.has(id))}
              onPick={(age) => void saveSelection(age)}
              className="w-full sm:w-72"
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={ai.loading || selectedIds.length > AI_MAX_SERIES}
              title={selectedIds.length > AI_MAX_SERIES ? t("genres.aiLimit") : undefined}
              onClick={() => void ai.suggest(selectedIds)}
            >
              {ai.loading ? t("genres.aiLoading") : t("genres.aiSuggest")}
            </Button>
          </SelectionToolbar>
        )}
      </section>
    </div>
  );
}
