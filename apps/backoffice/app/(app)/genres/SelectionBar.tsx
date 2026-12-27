"use client";

import { useState } from "react";

import { GenreInput } from "@/app/components/GenreInput";
import { SelectionToolbar } from "@/app/components/SeriesBrowse";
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
    <SelectionToolbar count={count} onClear={onClear}>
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
    </SelectionToolbar>
  );
}
