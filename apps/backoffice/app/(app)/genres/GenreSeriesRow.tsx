"use client";

import Image from "next/image";
import Link from "next/link";
import { useState, type ReactNode } from "react";

import { GenreInput } from "@/app/components/GenreInput";
import { getBookCoverUrl, type SeriesDto } from "@/lib/api";
import type { GenreSuggestion } from "@/lib/api/browser";
import { batchSubject, minAgeSubject, type GenreWrite } from "@/lib/genres/actions";
import { useTranslation } from "@/lib/i18n/context";

const CHIP = "rounded-[6px] px-2 py-0.5 text-[13px] disabled:opacity-50";

function SuggestionChip({
  disabled,
  title,
  onClick,
  children,
}: {
  disabled: boolean;
  title: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      aria-label={title}
      title={title}
      onClick={onClick}
      className={`${CHIP} bg-highlight-soft text-highlight outline-dashed outline-1 -outline-offset-1 outline-highlight/60 transition-colors hover:bg-highlight hover:text-highlight-foreground`}
    >
      ✓ {children}
    </button>
  );
}

interface GenreSeriesRowProps {
  series: SeriesDto;
  libraryName: string | undefined;
  /** Known genres, offered while typing. */
  genres: readonly string[];
  suggestion: GenreSuggestion | undefined;
  selected: boolean;
  onToggle: () => void;
  busy: (subject: string) => boolean;
  onWrite: (write: GenreWrite) => void;
  onDismiss: () => void;
}

/** One series: its genres, removable one by one, a field to add one, and what the AI suggests. */
export function GenreSeriesRow({
  series,
  libraryName,
  genres,
  suggestion,
  selected,
  onToggle,
  busy,
  onWrite,
  onDismiss,
}: GenreSeriesRowProps) {
  const { t } = useTranslation();
  const [adding, setAdding] = useState(false);
  const [input, setInput] = useState("");
  const seriesId = series.series_id;
  const batchBusy = busy(batchSubject());
  const cover = series.first_book_id
    ? getBookCoverUrl(series.first_book_id, series.first_book_updated_at)
    : series.cover_url;
  const volumes = t("genres.volumes", {
    count: String(series.book_count),
    plural: series.book_count !== 1 ? "s" : "",
  });

  const closeInput = () => {
    setInput("");
    setAdding(false);
  };

  return (
    <li className="grid grid-cols-[20px_40px_minmax(0,1fr)] items-center gap-x-3.5 gap-y-2 border-b border-border py-2.5 lg:grid-cols-[20px_40px_minmax(0,1fr)_minmax(0,1.5fr)]">
      <input
        type="checkbox"
        checked={selected}
        onChange={onToggle}
        aria-label={series.name}
        className="h-[18px] w-[18px] cursor-pointer accent-primary"
      />
      <span className="relative block h-[60px] w-10 overflow-hidden rounded-[5px] bg-muted">
        {cover && <Image src={cover} alt="" fill sizes="40px" className="object-cover" />}
      </span>
      <div className="min-w-0">
        <Link
          href={`/series/${seriesId}` as any}
          className="block truncate font-semibold text-foreground transition-colors hover:text-primary"
        >
          {series.name}
        </Link>
        <span className="block truncate text-sm text-muted-foreground">
          {[libraryName, volumes].filter(Boolean).join(", ")}
        </span>
      </div>
      <div className="col-start-3 flex min-w-0 flex-wrap items-center gap-1.5 lg:col-start-auto">
        {series.genres.map((genre) => (
          <span key={genre} className={`${CHIP} inline-flex items-center bg-muted text-foreground`}>
            {genre}
            <button
              type="button"
              disabled={busy(genre)}
              aria-label={t("genres.removeFrom", { genre, series: series.name })}
              onClick={() => onWrite({ type: "unassign", genre, seriesId })}
              className="-mr-1 ml-0.5 px-1 text-muted-foreground transition-colors hover:text-destructive disabled:opacity-50"
            >
              ×
            </button>
          </span>
        ))}
        {suggestion?.tags.map((genre) => (
          <SuggestionChip
            key={genre}
            title={t("genres.acceptTag", { genre })}
            disabled={batchBusy || busy(genre)}
            onClick={() => onWrite({ type: "applySuggestion", genre, seriesId })}
          >
            {genre}
          </SuggestionChip>
        ))}
        {suggestion?.min_age != null && (
          <SuggestionChip
            title={t("genres.aiApplyAge", { age: String(suggestion.min_age) })}
            disabled={batchBusy || busy(minAgeSubject(seriesId))}
            onClick={() => onWrite({ type: "applyAgeSuggestion", seriesId, minAge: suggestion.min_age ?? 0 })}
          >
            {suggestion.min_age === 0 ? t("metadata.age.allAges") : t("genres.age", { age: String(suggestion.min_age) })}
          </SuggestionChip>
        )}
        {suggestion && (
          <button
            type="button"
            disabled={batchBusy}
            onClick={onDismiss}
            className={`${CHIP} text-muted-foreground transition-colors hover:text-foreground`}
          >
            {t("genres.dismiss")}
          </button>
        )}
        {adding ? (
          <GenreInput
            autoFocus
            className="w-44"
            genres={genres}
            exclude={series.genres}
            value={input}
            onChange={setInput}
            onPick={(genre) => {
              onWrite({ type: "assign", genre, seriesIds: [seriesId] });
              setInput("");
            }}
            onCancel={closeInput}
            label={t("genres.add")}
          />
        ) : (
          <button
            type="button"
            aria-label={t("genres.addTo", { series: series.name })}
            onClick={() => setAdding(true)}
            className={`${CHIP} text-muted-foreground outline-dashed outline-1 -outline-offset-1 outline-border transition-colors hover:text-foreground hover:outline-muted-foreground`}
          >
            + {t("genres.genre")}
          </button>
        )}
      </div>
    </li>
  );
}
