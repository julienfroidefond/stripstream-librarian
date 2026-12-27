"use client";

import { useState, type FormEvent, type ReactNode } from "react";

import { Button } from "@/app/components/ui";
import { useTranslation } from "@/lib/i18n/context";

function Count({ total }: { total: number }) {
  const { t } = useTranslation();
  return (
    <span className="ml-2 text-sm font-normal tabular-nums text-muted-foreground">
      {t("genres.seriesCount", { count: String(total), plural: total !== 1 ? "s" : "" })}
    </span>
  );
}

/** Title of the current view, with its actions on the right. */
export function ViewHeading({ title, total, children }: { title: string; total: number; children?: ReactNode }) {
  return (
    <div className="mb-4 flex min-h-9 flex-wrap items-center gap-2">
      <h2 className="mr-auto min-w-0 text-xl font-semibold text-foreground">
        {title}
        <Count total={total} />
      </h2>
      {children}
    </div>
  );
}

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
