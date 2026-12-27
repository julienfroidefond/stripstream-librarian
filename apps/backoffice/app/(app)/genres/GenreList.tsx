"use client";

import { useState } from "react";

import { SideItemContent, SideSeparator, sideItemClass } from "@/app/components/SideList";
import type { GenreBrowsePage } from "@/lib/api";
import { ALL_VIEW, UNTAGGED_VIEW, genreList, sameView, type GenreView } from "@/lib/genres/browse";
import { useTranslation } from "@/lib/i18n/context";

interface GenreListProps {
  view: GenreView;
  facets: GenreBrowsePage["facets"];
  onSelect: (view: GenreView) => void;
}

/** Left list of the page: what is left to tag, every series, then each genre, most used first. */
export function GenreList({ view, facets, onSelect }: GenreListProps) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const genres = genreList(facets.genres, query);

  const entry = (key: string, target: GenreView, label: string, count: number) => (
    <button
      key={key}
      type="button"
      aria-pressed={sameView(view, target)}
      onClick={() => onSelect(target)}
      className={sideItemClass(sameView(view, target))}
    >
      <SideItemContent label={label} count={count} />
    </button>
  );

  return (
    <nav aria-label={t("genres.list")} className="flex min-w-0 flex-col gap-2 md:sticky md:top-20 md:gap-0">
      <div className="flex gap-1 md:flex-col md:gap-0.5">
        {entry("view:untagged", UNTAGGED_VIEW, t("genres.untagged"), facets.untagged)}
        {entry("view:all", ALL_VIEW, t("genres.allSeries"), facets.total)}
      </div>
      <SideSeparator />
      <input
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={t("genres.find")}
        aria-label={t("genres.find")}
        className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:mb-1.5"
      />
      <div className="flex gap-1 overflow-x-auto pb-1 md:max-h-[60vh] md:flex-col md:gap-0.5 md:overflow-y-auto md:pb-0">
        {genres.map((genre) =>
          entry(`genre:${genre.name}`, { kind: "genre", name: genre.name }, genre.name, genre.series_count),
        )}
        {genres.length === 0 && <p className="px-2.5 py-1.5 text-sm text-muted-foreground">{t("genres.noGenres")}</p>}
      </div>
    </nav>
  );
}
