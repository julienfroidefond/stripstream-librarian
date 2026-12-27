"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";

import { Icon, SearchInput } from "@/app/components/ui";
import type { LibraryDto } from "@/lib/api";
import { useTranslation } from "@/lib/i18n/context";

const SEARCH_DEBOUNCE_MS = 300;

interface MetadataFiltersProps {
  /** Rest of the page state (tab, view…), kept when a filter changes. */
  query: Record<string, string>;
  search: string;
  libraryId: string;
  libraries: LibraryDto[];
  /** Controls at the end of the row. */
  children?: ReactNode;
}

/** Search and library on one row; every change is a new server render of the page. */
export function MetadataFilters({ query, search, libraryId, libraries, children }: MetadataFiltersProps) {
  const { t } = useTranslation();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [text, setText] = useState(search);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const apply = (q: string, library: string) => {
    clearTimeout(timer.current);
    const params = new URLSearchParams(query);
    if (q.trim()) params.set("q", q.trim());
    if (library) params.set("library", library);
    startTransition(() => router.replace(`/metadata?${params}` as any, { scroll: false }));
  };

  return (
    <form
      role="search"
      aria-busy={pending}
      onSubmit={(event) => {
        event.preventDefault();
        apply(text, libraryId);
      }}
      className="mb-2 flex flex-wrap items-center gap-2"
    >
      <div className="min-w-0 flex-1 basis-full sm:basis-56">
        <SearchInput
          type="search"
          value={text}
          onChange={(event) => {
            const value = event.target.value;
            setText(value);
            clearTimeout(timer.current);
            timer.current = setTimeout(() => apply(value, libraryId), SEARCH_DEBOUNCE_MS);
          }}
          placeholder={t("metadata.gapsSearchPlaceholder")}
          aria-label={t("common.search")}
          icon={<Icon name="search" size="sm" />}
          className="h-9"
        />
      </div>
      {libraries.length > 1 && (
        <select
          aria-label={t("books.library")}
          value={libraryId}
          onChange={(event) => apply(text, event.target.value)}
          className="h-9 min-w-0 rounded-md border border-input bg-background px-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <option value="">{t("books.allLibraries")}</option>
          {libraries.map((library) => (
            <option key={library.id} value={library.id}>
              {library.name}
            </option>
          ))}
        </select>
      )}
      {children}
    </form>
  );
}
