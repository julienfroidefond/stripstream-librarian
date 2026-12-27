/**
 * AI suggestions for the metadata worklists, without React.
 *
 * A suggestion is held as a draft of the editor's form: accepting it, whole or
 * one field at a time, and editing it before saving go through the same body
 * builders as a value typed by hand.
 */

import type {
  BookDetailsDto,
  BookMetadataSuggestion,
  SeriesMetadataDto,
  SeriesMetadataSuggestion,
} from "@/lib/api";
import {
  EMPTY_BOOK_DRAFT,
  EMPTY_SERIES_DRAFT,
  EMPTY_TAGS,
  draftTags,
  filledFields,
  pickFields,
  type BookDraft,
  type SeriesDraft,
  type TagDraft,
} from "./fill";
import { gapsForTab, type GapDef, type GapTab } from "./gaps";

/** `POST /metadata/ai-suggest/*` accepts 1 to 10 ids. */
export const AI_MAX_ITEMS = 10;

/** Gap value → form field. A gap absent from here is never asked to the AI. */
const SERIES_FIELDS: Record<string, keyof SeriesDraft> = {
  no_description: "description",
  no_genre: "genres",
  no_authors: "authors",
  no_publishers: "publishers",
  no_year: "year",
  no_min_age: "minAge",
  no_status: "status",
  no_total_volumes: "totalVolumes",
};

const BOOK_FIELDS: Record<string, keyof BookDraft> = {
  no_summary: "summary",
  no_author: "authors",
  no_publish_date: "publishDate",
  no_language: "language",
  no_volume: "volume",
};

function fieldOf(tab: GapTab, gap: string): string | undefined {
  return tab === "series" ? SERIES_FIELDS[gap] : BOOK_FIELDS[gap];
}

/** Whether the AI can propose a value for at least one of these gaps. */
export function canSuggest(tab: GapTab, missing: readonly GapDef[]): boolean {
  return missing.some((gap) => fieldOf(tab, gap.value) !== undefined);
}

const tags = (values: string[] | undefined): TagDraft => (values?.length ? { values, input: "" } : EMPTY_TAGS);
const digits = (value: number | undefined): string => (value === undefined ? "" : String(value));

export function seriesSuggestionDraft(suggestion: SeriesMetadataSuggestion): SeriesDraft {
  return {
    description: suggestion.description ?? "",
    genres: tags(suggestion.genres),
    authors: tags(suggestion.authors),
    publishers: tags(suggestion.publishers),
    year: digits(suggestion.start_year),
    minAge: suggestion.min_age ?? null,
    status: suggestion.status ?? "",
    totalVolumes: digits(suggestion.total_volumes),
  };
}

export function bookSuggestionDraft(suggestion: BookMetadataSuggestion): BookDraft {
  return {
    ...EMPTY_BOOK_DRAFT,
    summary: suggestion.summary ?? "",
    authors: tags(suggestion.authors),
    publishDate: suggestion.publish_date ?? "",
    language: suggestion.language ?? "",
    volume: digits(suggestion.volume),
  };
}

export interface SuggestedField {
  readonly gap: GapDef;
  readonly field: string;
  readonly text: string;
}

/** Proposed values in the order of the page's fields, as text; the caller words ages and statuses. */
export function suggestedFields(
  tab: GapTab,
  draft: SeriesDraft | BookDraft,
  format: (field: string, value: string | number) => string,
): SuggestedField[] {
  const filled: readonly string[] = filledFields(draft);
  return gapsForTab(tab).flatMap((gap) => {
    const field = fieldOf(tab, gap.value);
    if (!field || !filled.includes(field)) return [];
    const value = (draft as unknown as Record<string, TagDraft | string | number>)[field];
    const text = typeof value === "object" ? draftTags(value).join(", ") : format(field, value);
    return [{ gap, field, text }];
  });
}

/**
 * A suggestion only fills what is still empty: the fields completed since it
 * was made (by hand, by a provider) are dropped just before the write.
 */
export function seriesSuggestionFor(current: SeriesMetadataDto, draft: SeriesDraft): SeriesDraft {
  const empty: Record<keyof SeriesDraft, boolean> = {
    description: !current.description,
    genres: current.genres.length === 0,
    authors: current.authors.length === 0,
    publishers: current.publishers.length === 0,
    year: current.start_year == null,
    minAge: current.min_age == null,
    status: !current.status,
    totalVolumes: current.total_volumes == null,
  };
  return pickFields(draft, EMPTY_SERIES_DRAFT, (field) => empty[field]);
}

export function bookSuggestionFor(current: BookDetailsDto, draft: BookDraft): BookDraft {
  const empty: Record<keyof BookDraft, boolean> = {
    summary: !current.summary,
    authors: current.authors.length === 0 && !current.author,
    isbn: !current.isbn,
    publishDate: !current.publish_date,
    language: !current.language,
    volume: current.volume == null,
  };
  return pickFields(draft, EMPTY_BOOK_DRAFT, (field) => empty[field]);
}
