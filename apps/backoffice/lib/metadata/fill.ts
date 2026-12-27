/**
 * Fill in missing metadata from the worklist, without React.
 *
 * `PATCH /series/{id}` and `PATCH /books/{id}` replace every field, locks
 * included: the body is built from the metadata read just before the write, and
 * only the fields the user filled in are changed.
 */

import type { BookDetailsDto, SeriesMetadataDto, UpdateBookRequest } from "@/lib/api";
import type { SeriesUpdateRequest } from "@/lib/api/browser";
import { pickLockableFields } from "./locks";

/** Tags already added plus the text still in the input. */
export interface TagDraft {
  readonly values: readonly string[];
  readonly input: string;
}

export const EMPTY_TAGS: TagDraft = { values: [], input: "" };

/** Values to save: a name typed but not confirmed with Enter still counts. */
export function draftTags({ values, input }: TagDraft): string[] {
  const typed = input.trim();
  return typed && !values.includes(typed) ? [...values, typed] : [...values];
}

export interface SeriesDraft {
  description: string;
  genres: TagDraft;
  authors: TagDraft;
  publishers: TagDraft;
  year: string;
  minAge: number | null;
  status: string;
  totalVolumes: string;
}

export const EMPTY_SERIES_DRAFT: SeriesDraft = {
  description: "",
  genres: EMPTY_TAGS,
  authors: EMPTY_TAGS,
  publishers: EMPTY_TAGS,
  year: "",
  minAge: null,
  status: "",
  totalVolumes: "",
};

export interface BookDraft {
  summary: string;
  authors: TagDraft;
  isbn: string;
  publishDate: string;
  language: string;
  volume: string;
}

export const EMPTY_BOOK_DRAFT: BookDraft = {
  summary: "",
  authors: EMPTY_TAGS,
  isbn: "",
  publishDate: "",
  language: "",
  volume: "",
};

function parseInteger(value: string): number | null {
  const typed = value.trim();
  return /^\d+$/.test(typed) ? Number.parseInt(typed, 10) : null;
}

const isTags = (value: unknown): value is TagDraft => typeof value === "object" && value !== null;

/** Nothing to save in this field. */
function isBlank(value: unknown): boolean {
  if (isTags(value)) return draftTags(value).length === 0;
  return value === null || (typeof value === "string" && !value.trim());
}

/** Fields kept as typed digits: a value that is not a number saves nothing. */
const NUMERIC_FIELDS: readonly string[] = ["year", "volume", "totalVolumes"];

/** Fields of the draft holding a value to save. */
export function filledFields<D extends SeriesDraft | BookDraft>(draft: D): (keyof D & string)[] {
  return (Object.keys(draft) as (keyof D & string)[]).filter(
    (field) =>
      !isBlank(draft[field]) &&
      (!NUMERIC_FIELDS.includes(field) || parseInteger(draft[field] as string) !== null),
  );
}

export function isDraftEmpty(draft: SeriesDraft | BookDraft): boolean {
  return filledFields(draft).length === 0;
}

/** `draft` completed by `proposed`: what was already typed wins. */
export function completeDraft<D extends SeriesDraft | BookDraft>(draft: D, proposed: D): D {
  const next = { ...draft };
  for (const field of filledFields(proposed)) {
    if (isBlank(draft[field])) next[field] = proposed[field];
  }
  return next;
}

/** `draft` with only the fields `keep` accepts; the others go back to `empty`. */
export function pickFields<D extends SeriesDraft | BookDraft>(
  draft: D,
  empty: D,
  keep: (field: keyof D & string) => boolean,
): D {
  const next = { ...empty };
  for (const field of filledFields(draft)) {
    if (keep(field)) next[field] = draft[field];
  }
  return next;
}

function filled(draft: TagDraft, current: string[]): string[] {
  const tags = draftTags(draft);
  return tags.length > 0 ? tags : current;
}

export function seriesFillBody(current: SeriesMetadataDto, draft: SeriesDraft): SeriesUpdateRequest {
  return {
    new_name: current.series_name,
    authors: filled(draft.authors, current.authors),
    genres: filled(draft.genres, current.genres),
    publishers: filled(draft.publishers, current.publishers),
    description: draft.description.trim() || current.description,
    start_year: parseInteger(draft.year) ?? current.start_year,
    min_age: draft.minAge ?? current.min_age,
    total_volumes: parseInteger(draft.totalVolumes) ?? current.total_volumes,
    status: draft.status || current.status,
    locked_fields: pickLockableFields(current.locked_fields, null),
  };
}

export function bookFillBody(current: BookDetailsDto, draft: BookDraft): UpdateBookRequest {
  const authors = filled(draft.authors, current.authors);
  return {
    title: current.title,
    author: draftTags(draft.authors)[0] ?? current.author,
    authors,
    series: current.series,
    volume: parseInteger(draft.volume) ?? current.volume,
    language: draft.language.trim() || current.language,
    summary: draft.summary.trim() || current.summary,
    isbn: draft.isbn.trim() || current.isbn,
    publish_date: draft.publishDate.trim() || current.publish_date,
    locked_fields: pickLockableFields(current.locked_fields, null),
  };
}
