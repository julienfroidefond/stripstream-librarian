"use client";

import { Icon, Modal } from "@/app/components/ui";
import { useTranslation } from "@/lib/i18n/context";
import { discoveryRatingLabel } from "@/lib/discovery/rating";
import type { DiscoverySuggestion } from "../page";

interface SeriesPreviewModalProps {
  suggestion: DiscoverySuggestion;
  isOpen: boolean;
  onClose: () => void;
  /** Shown only while the series can still be added. */
  onAdd?: () => void;
}

export function SeriesPreviewModal({ suggestion, isOpen, onClose, onAdd }: SeriesPreviewModalProps) {
  const { t } = useTranslation();

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={suggestion.title}
      maxWidth="md"
      footer={
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-2 rounded-lg border border-border text-sm hover:bg-muted transition-colors"
          >
            {t("common.close")}
          </button>
          {onAdd && (
            <button
              type="button"
              onClick={onAdd}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-primary text-primary-foreground text-sm font-medium hover:bg-primary/90 transition-colors"
            >
              <Icon name="plus" size="sm" />
              {t("discovery.add")}
            </button>
          )}
        </div>
      }
    >
      <div className="p-5 space-y-4">
        <div className="flex gap-4">
          <div className="w-24 sm:w-28 shrink-0 aspect-[2/3] rounded-lg overflow-hidden bg-muted">
            {suggestion.cover_url ? (
              <img
                src={suggestion.cover_url}
                alt={suggestion.title}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-muted-foreground/40">
                <Icon name="books" size="lg" />
              </div>
            )}
          </div>

          <div className="min-w-0 flex-1 space-y-2">
            {suggestion.authors.length > 0 && (
              <p className="text-sm text-muted-foreground">{suggestion.authors.join(", ")}</p>
            )}

            {suggestion.genres.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {suggestion.genres.map((genre) => (
                  <span
                    key={genre}
                    className="text-2xs px-1.5 py-0.5 rounded-full bg-muted text-muted-foreground"
                  >
                    {genre}
                  </span>
                ))}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
              {suggestion.status && (
                <span className="capitalize">{suggestion.status.toLowerCase()}</span>
              )}
              {suggestion.start_year && <span>{suggestion.start_year}</span>}
              {suggestion.total_volumes !== null && (
                <span>{t("discovery.volumes", { count: suggestion.total_volumes })}</span>
              )}
              {suggestion.rating != null && (
                <span className="inline-flex items-center gap-1 font-semibold text-warning tabular-nums">
                  ★ {discoveryRatingLabel(suggestion.rating, suggestion.rating_scale)}
                </span>
              )}
            </div>
          </div>
        </div>

        {suggestion.description ? (
          <p className="text-sm text-foreground/90 leading-relaxed whitespace-pre-line">
            {suggestion.description}
          </p>
        ) : (
          <p className="text-sm italic text-muted-foreground">{t("discovery.noDescription")}</p>
        )}
      </div>
    </Modal>
  );
}
