"use client";

import type { ReactNode } from "react";

import { Icon, SearchInput } from "@/app/components/ui";
import type { LibraryDto } from "@/lib/api";
import { useTranslation } from "@/lib/i18n/context";

/** Pieces shared by the "one view at a time" series pages: genres and ages. */

/** Title of the current view, with its actions on the right. */
export function ViewHeading({ title, total, children }: { title: string; total: number; children?: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="mb-4 flex min-h-9 flex-wrap items-center gap-2">
      <h2 className="mr-auto min-w-0 text-xl font-semibold text-foreground">
        {title}
        <span className="ml-2 text-sm font-normal tabular-nums text-muted-foreground">
          {t("genres.seriesCount", { count: String(total), plural: total !== 1 ? "s" : "" })}
        </span>
      </h2>
      {children}
    </div>
  );
}

interface BrowseFiltersProps {
  search: string;
  onSearch: (text: string) => void;
  libraryId: string;
  onLibrary: (libraryId: string) => void;
  libraries: LibraryDto[];
}

export function BrowseFilters({ search, onSearch, libraryId, onLibrary, libraries }: BrowseFiltersProps) {
  const { t } = useTranslation();
  return (
    <div className="mb-2 flex flex-wrap gap-2">
      <div className="min-w-0 flex-1 basis-56">
        <SearchInput
          type="search"
          value={search}
          onChange={(event) => onSearch(event.target.value)}
          placeholder={t("genres.searchSeries")}
          aria-label={t("genres.searchSeries")}
          icon={<Icon name="search" size="sm" />}
          className="h-9"
        />
      </div>
      {libraries.length > 1 && (
        <select
          aria-label={t("books.library")}
          value={libraryId}
          onChange={(event) => onLibrary(event.target.value)}
          className="h-9 max-w-full rounded-md border border-input bg-background px-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <option value="">{t("books.allLibraries")}</option>
          {libraries.map((library) => (
            <option key={library.id} value={library.id}>
              {library.name}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

export function SelectAll({ selected, total, onChange }: { selected: number; total: number; onChange: () => void }) {
  const { t } = useTranslation();
  return (
    <label className="flex w-fit cursor-pointer items-center gap-3.5 py-2 text-sm text-muted-foreground">
      <input
        type="checkbox"
        checked={selected === total}
        ref={(node) => {
          if (node) node.indeterminate = selected > 0 && selected < total;
        }}
        onChange={onChange}
        className="h-[18px] w-[18px] cursor-pointer accent-primary"
      />
      {t("genres.selectAll")}
    </label>
  );
}

/** Actions on the checked series, stuck to the bottom of the screen while there are any. */
export function SelectionToolbar({
  count,
  onClear,
  children,
}: {
  count: number;
  onClear: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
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
      {children}
    </div>
  );
}
