"use client";

import { useState } from "react";

import { GenreInput } from "@/app/components/GenreInput";
import { Button } from "@/app/components/ui";
import { useTranslation } from "@/lib/i18n/context";

interface SelectionBarProps {
  count: number;
  genres: readonly string[];
  busy: (genre: string) => boolean;
  onAssign: (genre: string) => Promise<boolean>;
  aiLoading: boolean;
  /** Undefined when the selection is too large for one AI request. */
  onSuggest?: () => void;
  onClear: () => void;
}

/** Actions on the checked series, stuck to the bottom of the screen while there are any. */
export function SelectionBar({ count, genres, busy, onAssign, aiLoading, onSuggest, onClear }: SelectionBarProps) {
  const { t } = useTranslation();
  const [input, setInput] = useState("");
  const typed = input.trim();
  // Same spelling as the existing genre, whatever the case typed.
  const genre = genres.find((name) => name.toLowerCase() === typed.toLowerCase()) ?? typed;
  const assigning = busy(genre);

  const assign = async () => {
    if (genre && (await onAssign(genre))) setInput("");
  };

  return (
    <div
      role="region"
      aria-label={t("genres.selection")}
      className="sticky bottom-3 z-20 mt-4 flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card px-3 py-2.5 shadow-xl"
    >
      <span className="mr-auto text-sm font-semibold tabular-nums text-foreground">
        {t("genres.selected", { count: String(count), plural: count !== 1 ? "s" : "" })}
        <button
          type="button"
          onClick={onClear}
          className="ml-3 font-normal text-muted-foreground transition-colors hover:text-foreground"
        >
          {t("genres.deselectAll")}
        </button>
      </span>
      <GenreInput
        className="w-full sm:w-48"
        placement="top"
        genres={genres}
        value={input}
        onChange={setInput}
        onPick={setInput}
        label={t("genres.add")}
        disabled={assigning}
      />
      <Button type="button" size="sm" disabled={!genre || assigning} onClick={() => void assign()}>
        {t("genres.assign")}
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={aiLoading || !onSuggest}
        title={onSuggest ? undefined : t("genres.aiLimit")}
        onClick={onSuggest}
      >
        {aiLoading ? t("genres.aiLoading") : t("genres.aiSuggest")}
      </Button>
    </div>
  );
}
