"use client";

import { CHIP_CLASS, SuggestionChip } from "@/app/components/SuggestionChip";
import { Button } from "@/app/components/ui";
import { ageLabel } from "@/lib/ages/browse";
import { useTranslation } from "@/lib/i18n/context";
import type { BookDraft, SeriesDraft } from "@/lib/metadata/fill";
import type { GapTab } from "@/lib/metadata/gaps";
import { suggestedFields } from "@/lib/metadata/suggestions";
import type { Suggestions } from "./useSuggestions";

/** Above the list: ask for the next items, then accept everything received. */
export function SuggestionActions<D extends SeriesDraft | BookDraft>({
  ai,
  ids,
}: {
  ai: Suggestions<D>;
  /** Listed items the AI can help with. */
  ids: readonly string[];
}) {
  const { t } = useTranslation();
  const received = ids.filter((id) => ai.drafts.has(id));
  if (ids.length === 0) return null;
  return (
    <div className="flex flex-wrap justify-end gap-2 py-2">
      <Button type="button" variant="outline" size="sm" disabled={ai.loading} onClick={() => ai.suggestNext(ids)}>
        {ai.loading ? t("genres.aiLoading") : t("genres.aiSuggest")}
      </Button>
      {received.length > 0 && (
        <Button
          type="button"
          size="sm"
          disabled={received.some((id) => ai.saving(id))}
          onClick={() => void ai.accept(received)}
        >
          {t("metadata.aiAcceptAll", { count: String(received.length), plural: received.length !== 1 ? "s" : "" })}
        </Button>
      )}
    </div>
  );
}

/** Under a row: each proposed value, accepted one by one or together. */
export function SuggestionStrip<D extends SeriesDraft | BookDraft>({
  tab,
  id,
  name,
  ai,
  statuses = {},
}: {
  tab: GapTab;
  id: string;
  name: string;
  ai: Suggestions<D>;
  /** Series status → translated label. */
  statuses?: Record<string, string>;
}) {
  const { t } = useTranslation();
  const draft = ai.drafts.get(id);
  if (!draft) return null;
  const busy = ai.saving(id);
  const format = (field: string, value: string | number) => {
    if (field === "minAge") return ageLabel(Number(value), t);
    if (field === "status") return statuses[value] ?? String(value);
    return String(value);
  };

  const fields = suggestedFields(tab, draft, format);

  return (
    <div role="group" aria-label={t("metadata.aiFor", { name })} className="flex flex-wrap items-center gap-1.5 pb-3 pl-14">
      {fields.map(({ gap, field, text }) => (
        <SuggestionChip
          key={field}
          title={t("metadata.aiAcceptField", { field: t(gap.fieldKey), value: text })}
          disabled={busy}
          onClick={() => void ai.accept([id], field)}
        >
          <span className="opacity-75">{t(gap.fieldKey)}</span> {text}
        </SuggestionChip>
      ))}
      {fields.length > 1 && (
        <button
          type="button"
          disabled={busy}
          onClick={() => void ai.accept([id])}
          className={`${CHIP_CLASS} font-semibold text-foreground transition-colors hover:text-primary`}
        >
          {t("metadata.aiAccept")}
        </button>
      )}
      <button
        type="button"
        disabled={busy}
        onClick={() => ai.dismiss(id)}
        className={`${CHIP_CLASS} text-muted-foreground transition-colors hover:text-foreground`}
      >
        {t("genres.dismiss")}
      </button>
    </div>
  );
}
