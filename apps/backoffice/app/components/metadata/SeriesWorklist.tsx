"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";

import { MetadataSearchModal } from "@/app/components/MetadataSearchModal";
import { providerLabel } from "@/app/components/ProviderIcon";
import { Button, toast } from "@/app/components/ui";
import { getBookCoverUrl, type SeriesDto, type SeriesGapsDto } from "@/lib/api";
import { browserApi, browserErrorMessage } from "@/lib/api/browser";
import { useTranslation } from "@/lib/i18n/context";
import { KNOWN_SERIES_STATUSES, seriesStatusLabels } from "@/lib/catalog/filters";
import { EMPTY_SERIES_DRAFT, isDraftEmpty, seriesFillBody, type SeriesDraft } from "@/lib/metadata/fill";
import { gapDefs, seriesGapsFromDto, type GapDef } from "@/lib/metadata/gaps";
import { canSuggest, seriesSuggestionDraft, seriesSuggestionFor } from "@/lib/metadata/suggestions";
import { SuggestionActions, SuggestionStrip } from "./AiSuggestions";
import { AgeField, GenresField, SelectField, TagsField, TextField } from "./fields";
import { GapEditor } from "./GapEditor";
import { useSuggestedDraft, useSuggestions, type SuggestionActionsApi, type Suggestions } from "./useSuggestions";
import { WorklistRow } from "./WorklistRow";

function coverOf(series: SeriesDto): string | null {
  return series.first_book_id
    ? getBookCoverUrl(series.first_book_id, series.first_book_updated_at)
    : series.cover_url;
}

/** Fetched once per page visit, the first time a series without genre is opened. */
function useGenreNames(needed: boolean): string[] {
  const [names, setNames] = useState<string[]>([]);
  useEffect(() => {
    if (!needed) return;
    let active = true;
    browserApi.series
      .genres()
      .then((genres) => active && setNames(genres))
      // Completion only: the field still accepts free text without it.
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [needed]);
  return names;
}

const suggestionsApi: SuggestionActionsApi<SeriesDraft> = {
  empty: EMPTY_SERIES_DRAFT,
  async ask(ids, locale) {
    const { suggestions } = await browserApi.metadata.aiSuggestSeries(ids, locale);
    return suggestions.map((suggestion) => [suggestion.id, seriesSuggestionDraft(suggestion)]);
  },
  async save(id, draft) {
    const current = await browserApi.series.metadata(id);
    const wanted = seriesSuggestionFor(current, draft);
    if (!isDraftEmpty(wanted)) await browserApi.series.update(id, seriesFillBody(current, wanted));
  },
};

function SeriesGapEditor({
  series,
  missing,
  ai,
}: {
  series: SeriesDto;
  missing: readonly GapDef[];
  ai: Suggestions<SeriesDraft>;
}) {
  const { t } = useTranslation();
  const suggestion = ai.drafts.get(series.series_id);
  const [draft, setDraft] = useSuggestedDraft(EMPTY_SERIES_DRAFT, suggestion);
  const lacks = (value: string) => missing.some((gap) => gap.value === value);
  const genres = useGenreNames(lacks("no_genre"));
  const set = (patch: Partial<SeriesDraft>) => setDraft((current) => ({ ...current, ...patch }));

  const save = async () => {
    // The PATCH replaces every field: start from what is stored right now.
    const current = await browserApi.series.metadata(series.series_id);
    await browserApi.series.update(series.series_id, seriesFillBody(current, draft));
    ai.dismiss(series.series_id);
  };

  return (
    <GapEditor
      missing={missing}
      empty={isDraftEmpty(draft)}
      onSave={save}
      sheetHref={`/series/${series.series_id}`}
      providerOnlyNote={(fields) => t("metadata.providerOnly", { fields })}
      onSuggest={canSuggest("series", missing) ? () => ai.suggest([series.series_id]) : undefined}
      suggesting={ai.loading}
      suggested={suggestion !== undefined}
    >
      {(pending) => (
        <>
          {lacks("no_description") && (
            <TextField
              multiline
              label={t("metadata.missing.description")}
              value={draft.description}
              onChange={(description) => set({ description })}
              disabled={pending}
            />
          )}
          {lacks("no_genre") && (
            <GenresField
              label={t("metadata.missing.genres")}
              genres={genres}
              draft={draft.genres}
              onChange={(value) => set({ genres: value })}
              disabled={pending}
            />
          )}
          {lacks("no_authors") && (
            <TagsField
              label={t("metadata.missing.authors")}
              draft={draft.authors}
              onChange={(authors) => set({ authors })}
              disabled={pending}
            />
          )}
          {lacks("no_publishers") && (
            <TagsField
              label={t("metadata.missing.publishers")}
              draft={draft.publishers}
              onChange={(publishers) => set({ publishers })}
              disabled={pending}
            />
          )}
          {lacks("no_year") && (
            <TextField
              numeric
              label={t("metadata.missing.year")}
              placeholder="2001"
              value={draft.year}
              onChange={(year) => set({ year })}
              disabled={pending}
            />
          )}
          {lacks("no_min_age") && (
            <AgeField
              label={t("metadata.missing.minAge")}
              value={draft.minAge}
              onChange={(minAge) => set({ minAge })}
              disabled={pending}
            />
          )}
          {lacks("no_status") && (
            <SelectField
              label={t("metadata.missing.status")}
              value={draft.status}
              options={KNOWN_SERIES_STATUSES.map((status) => ({ value: status, label: t(`seriesStatus.${status}`) }))}
              onChange={(status) => set({ status })}
              disabled={pending}
            />
          )}
          {lacks("no_total_volumes") && (
            <TextField
              numeric
              label={t("metadata.missing.totalVolumes")}
              placeholder="12"
              value={draft.totalVolumes}
              onChange={(totalVolumes) => set({ totalVolumes })}
              disabled={pending}
            />
          )}
        </>
      )}
    </GapEditor>
  );
}

function OpenOnMount({ open }: { open: () => void }) {
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    open();
  }, [open]);
  return null;
}

function RefreshLinkButton({ linkId, provider }: { linkId: string; provider: string }) {
  const { t } = useTranslation();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const refresh = () =>
    startTransition(async () => {
      try {
        await browserApi.metadata.refreshLink(linkId);
        toast(t("metadata.refreshed", { provider }));
        router.refresh();
      } catch (error) {
        toast(browserErrorMessage(error, t("metadata.refreshFailed", { provider })), "error");
      }
    });
  return (
    <Button type="button" variant="outline" size="sm" disabled={pending} onClick={refresh} className="shrink-0">
      {pending ? t("metadata.refreshing") : t("metadata.refresh")}
    </Button>
  );
}

interface SeriesWorklistProps {
  series: SeriesDto[];
  gaps: SeriesGapsDto[];
  /** Selected view: `incomplete`, `all` or a gap value. */
  view: string;
  /** Library id → name. */
  libraryNames: Record<string, string>;
}

export function SeriesWorklist({ series, gaps, view, libraryNames }: SeriesWorklistProps) {
  const { t } = useTranslation();
  const [expandedId, setExpandedId] = useState<string | null>(null);
  // Held by the list, not by the row: a completed series leaves the list while
  // the modal still shows its sync report.
  const [searched, setSearched] = useState<{ series: SeriesDto; attempt: number } | null>(null);
  const gapsById = new Map(gaps.map((entry) => [entry.series_id, entry]));
  const ai = useSuggestions(suggestionsApi);
  const statuses = seriesStatusLabels(t);
  const rows = series.map((item) => {
    const detail = gapsById.get(item.series_id);
    const values = detail?.gaps ?? seriesGapsFromDto(item);
    return { item, detail, values, missing: gapDefs("series", values, view) };
  });
  const askable = rows.filter(({ missing }) => canSuggest("series", missing)).map(({ item }) => item.series_id);

  return (
    <>
      <SuggestionActions ai={ai} ids={askable} />
      <ul className="border-t border-border">
        {rows.map(({ item, detail, values, missing }) => {
          const provider = detail?.link_provider ?? item.metadata_provider;
          const source = provider
            ? t("metadata.linkedWith", { provider: providerLabel(provider) })
            : t("metadata.noProvider");
          return (
            <WorklistRow
              key={item.series_id}
              coverUrl={coverOf(item)}
              title={item.name === "unclassified" ? t("books.unclassified") : item.name}
              subtitle={[libraryNames[item.library_id], source].filter(Boolean).join(", ")}
              missing={missing}
              expanded={expandedId === item.series_id}
              onToggle={() => setExpandedId(expandedId === item.series_id ? null : item.series_id)}
              action={
                missing.length === 0 ? null : detail?.link_id && provider ? (
                  <RefreshLinkButton linkId={detail.link_id} provider={providerLabel(provider)} />
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="shrink-0"
                    onClick={() => setSearched({ series: item, attempt: (searched?.attempt ?? 0) + 1 })}
                  >
                    {t("metadata.find")}
                  </Button>
                )
              }
              suggestion={<SuggestionStrip tab="series" id={item.series_id} name={item.name} ai={ai} statuses={statuses} />}
            >
              {/* A new set of gaps is a new form: what was saved must not stay typed. */}
              <SeriesGapEditor key={values.join()} series={item} missing={missing} ai={ai} />
            </WorklistRow>
          );
        })}
      </ul>
      {searched && (
        <MetadataSearchModal
          key={searched.attempt}
          libraryId={searched.series.library_id}
          seriesName={searched.series.name}
          existingLink={null}
          initialMissing={null}
        >
          {(open) => <OpenOnMount open={open} />}
        </MetadataSearchModal>
      )}
    </>
  );
}
