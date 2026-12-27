"use client";

import { useState, type FormEvent } from "react";

import { ViewHeading } from "@/app/components/SeriesBrowse";
import { Button } from "@/app/components/ui";
import { useTranslation } from "@/lib/i18n/context";

interface GenreHeadingProps {
  genre: string;
  total: number;
  busy: boolean;
  onRename: (newName: string) => Promise<boolean>;
  onDelete: () => void;
}

/** Title of one genre: renamed in place, or removed from every series. */
export function GenreHeading({ genre, total, busy, onRename, onDelete }: GenreHeadingProps) {
  const { t } = useTranslation();
  const [name, setName] = useState<string | null>(null);

  if (name === null) {
    return (
      <ViewHeading title={genre} total={total}>
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setName(genre)}>
          {t("genres.rename")}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={onDelete}
          className="hover:text-destructive"
        >
          {t("genres.delete")}
        </Button>
      </ViewHeading>
    );
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (await onRename(name)) setName(null);
  };

  return (
    <form onSubmit={submit} className="mb-4 flex min-h-9 items-center gap-2">
      <input
        type="text"
        autoFocus
        value={name}
        disabled={busy}
        aria-label={t("genres.newName")}
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => event.key === "Escape" && setName(null)}
        className="h-9 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-base font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:max-w-sm"
      />
      <Button type="submit" size="sm" disabled={busy || !name.trim()}>
        {t("common.save")}
      </Button>
      <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => setName(null)}>
        {t("common.cancel")}
      </Button>
    </form>
  );
}
