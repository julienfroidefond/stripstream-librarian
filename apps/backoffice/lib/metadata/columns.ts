/**
 * Colonnes configurables des tables de la page Métadonnées.
 *
 * Chaque table (séries, livres) propose la liste complète de ses champs
 * affichables. La sélection vit dans un cookie dédié, lu côté serveur au rendu
 * et écrit côté client par `MetadataColumnsButton` — même mécanique que
 * `view_mode` (`lib/catalog/viewMode.ts`) : les filtres réécrivent les
 * searchParams à chaque changement et écraseraient un `columns` dans l'URL.
 *
 * Le module est pur (pas de React, pas d'appel API) pour rester importable des
 * deux côtés.
 */

import type { TranslationKey } from "../i18n/fr";

export type MetadataTableKind = "series" | "books";

export interface MetadataColumnDef {
  /** Stable key, matched against the DTO field and the cookie value. */
  key: string;
  labelKey: TranslationKey;
  /** Identity of the row: can never be hidden. */
  required?: boolean;
  /** New, secondary field: hidden until the user opts in. */
  hiddenByDefault?: boolean;
}

export const SERIES_COLUMNS: readonly MetadataColumnDef[] = [
  { key: "cover", labelKey: "metadata.table.cover" },
  { key: "name", labelKey: "metadata.table.name", required: true },
  { key: "library", labelKey: "metadata.table.library", hiddenByDefault: true },
  { key: "provider", labelKey: "metadata.table.provider" },
  { key: "status", labelKey: "metadata.table.status" },
  { key: "year", labelKey: "metadata.table.year" },
  { key: "age", labelKey: "metadata.table.minAge", hiddenByDefault: true },
  { key: "genres", labelKey: "metadata.table.genres" },
  { key: "volumes", labelKey: "metadata.table.volumes" },
  { key: "read", labelKey: "metadata.table.read", hiddenByDefault: true },
  { key: "missing", labelKey: "metadata.table.missing" },
  { key: "rating", labelKey: "metadata.table.rating" },
];

export const BOOKS_COLUMNS: readonly MetadataColumnDef[] = [
  { key: "title", labelKey: "metadata.table.title", required: true },
  { key: "series", labelKey: "metadata.table.series" },
  { key: "volume", labelKey: "metadata.table.volume" },
  { key: "volumeType", labelKey: "metadata.table.volumeType", hiddenByDefault: true },
  { key: "authors", labelKey: "metadata.table.authors" },
  { key: "library", labelKey: "metadata.table.library", hiddenByDefault: true },
  { key: "language", labelKey: "metadata.table.language" },
  { key: "pages", labelKey: "metadata.table.pages" },
  { key: "format", labelKey: "metadata.table.format" },
  { key: "size", labelKey: "metadata.table.size", hiddenByDefault: true },
  { key: "publishDate", labelKey: "metadata.table.publishDate", hiddenByDefault: true },
  { key: "readingStatus", labelKey: "metadata.table.readingStatus", hiddenByDefault: true },
  { key: "summary", labelKey: "metadata.table.summary" },
  { key: "isbn", labelKey: "metadata.table.isbn" },
  { key: "updated", labelKey: "metadata.table.updated", hiddenByDefault: true },
];

const COLUMNS: Record<MetadataTableKind, readonly MetadataColumnDef[]> = {
  series: SERIES_COLUMNS,
  books: BOOKS_COLUMNS,
};

const COOKIES: Record<MetadataTableKind, string> = {
  series: "metadata_columns_series",
  books: "metadata_columns_books",
};

/** Cookie lifetime (1 year), in seconds. */
export const METADATA_COLUMNS_MAX_AGE = 60 * 60 * 24 * 365;

export function metadataColumns(kind: MetadataTableKind): readonly MetadataColumnDef[] {
  return COLUMNS[kind];
}

export function metadataColumnCookie(kind: MetadataTableKind): string {
  return COOKIES[kind];
}

/** Columns shown when the user has no saved preference. */
export function defaultVisibleColumns(kind: MetadataTableKind): string[] {
  return COLUMNS[kind].filter((column) => column.required || !column.hiddenByDefault).map((column) => column.key);
}

/**
 * Cookie value → visible keys, in the canonical column order.
 *
 * Unknown keys are dropped, required columns are always restored, and an empty
 * or fully unknown value falls back to the default selection. A selection that
 * only keeps required columns is valid and preserved.
 */
export function parseVisibleColumns(kind: MetadataTableKind, raw: string | undefined | null): string[] {
  const defs = COLUMNS[kind];
  const known = new Set(defs.map((column) => column.key));
  const requested = (raw ?? "")
    .split(",")
    .map((key) => key.trim())
    .filter((key) => known.has(key));

  const chosen = new Set(requested.length > 0 ? requested : defaultVisibleColumns(kind));
  for (const column of defs) {
    if (column.required) chosen.add(column.key);
  }

  return defs.filter((column) => chosen.has(column.key)).map((column) => column.key);
}

/** Visible keys → cookie value, in the canonical column order. */
export function serializeVisibleColumns(kind: MetadataTableKind, keys: readonly string[]): string {
  const chosen = new Set(keys);
  for (const column of COLUMNS[kind]) {
    if (column.required) chosen.add(column.key);
  }
  return COLUMNS[kind]
    .filter((column) => chosen.has(column.key))
    .map((column) => column.key)
    .join(",");
}
