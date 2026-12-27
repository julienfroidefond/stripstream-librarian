"use client";

import Image from "next/image";
import Link from "next/link";

import { AgePicker } from "@/app/components/AgePicker";
import { getBookCoverUrl, type AgeSuggestion, type SeriesDto } from "@/lib/api";
import { useTranslation } from "@/lib/i18n/context";

interface AgeSeriesRowProps {
  series: SeriesDto;
  libraryName: string | undefined;
  suggestion: AgeSuggestion | undefined;
  selected: boolean;
  onToggle: () => void;
  saving: boolean;
  onPick: (age: number | null) => void;
  onDismiss: () => void;
}

/** One series: what helps to judge it (genres), its age, and what the AI proposes with its reason. */
export function AgeSeriesRow({
  series,
  libraryName,
  suggestion,
  selected,
  onToggle,
  saving,
  onPick,
  onDismiss,
}: AgeSeriesRowProps) {
  const { t } = useTranslation();
  const cover = series.first_book_id
    ? getBookCoverUrl(series.first_book_id, series.first_book_updated_at)
    : series.cover_url;

  return (
    <li className="grid grid-cols-[20px_40px_minmax(0,1fr)] items-center gap-x-3.5 gap-y-2 border-b border-border py-2.5 lg:grid-cols-[20px_40px_minmax(0,1fr)_320px]">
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
          href={`/series/${series.series_id}` as any}
          className="block truncate font-semibold text-foreground transition-colors hover:text-primary"
        >
          {series.name}
        </Link>
        <span className="block truncate text-sm text-muted-foreground">
          {series.genres.length > 0 ? series.genres.join(", ") : (libraryName ?? "")}
        </span>
      </div>
      <div className="col-start-3 min-w-0 lg:col-start-auto">
        <AgePicker
          label={t("ages.ageOf", { series: series.name })}
          value={series.min_age}
          suggested={suggestion?.min_age}
          disabled={saving}
          onPick={onPick}
        />
        {suggestion && (
          <p className="mt-1 flex items-baseline gap-2 text-[13px] text-muted-foreground">
            <span className="min-w-0 flex-1">{suggestion.reason ?? t("ages.suggested")}</span>
            <button
              type="button"
              disabled={saving}
              onClick={onDismiss}
              className="shrink-0 transition-colors hover:text-foreground disabled:opacity-50"
            >
              {t("genres.dismiss")}
            </button>
          </p>
        )}
      </div>
    </li>
  );
}
