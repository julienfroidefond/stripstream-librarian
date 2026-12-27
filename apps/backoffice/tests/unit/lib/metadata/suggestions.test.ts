import { describe, expect, it } from "vitest";

import type { BookDetailsDto, SeriesMetadataDto } from "@/lib/api";
import { EMPTY_BOOK_DRAFT, EMPTY_SERIES_DRAFT, isDraftEmpty } from "@/lib/metadata/fill";
import { SERIES_GAPS, gapDefs } from "@/lib/metadata/gaps";
import {
  bookSuggestionDraft,
  bookSuggestionFor,
  canSuggest,
  seriesSuggestionDraft,
  seriesSuggestionFor,
  suggestedFields,
} from "@/lib/metadata/suggestions";

const full = {
  id: "s1",
  description: "Néo-Tokyo",
  genres: ["SF"],
  authors: ["Otomo", "Autre"],
  publishers: ["Glénat"],
  start_year: 1982,
  min_age: 0,
  status: "ended",
  total_volumes: 6,
};

describe("suggestion drafts", () => {
  it("leaves absent values empty", () => {
    expect(seriesSuggestionDraft({ id: "s1" })).toEqual(EMPTY_SERIES_DRAFT);
    expect(bookSuggestionDraft({ id: "b1" })).toEqual(EMPTY_BOOK_DRAFT);
  });

  it("covers every hand-fillable series field", () => {
    const fields = suggestedFields("series", seriesSuggestionDraft(full), (field, value) => `${field}=${value}`);
    expect(fields.map(({ gap }) => gap.value)).toEqual(SERIES_GAPS.filter((gap) => gap.fillable).map((gap) => gap.value));
    expect(fields.map(({ text }) => text)).toEqual([
      "description=Néo-Tokyo",
      "SF",
      "Otomo, Autre",
      "Glénat",
      "year=1982",
      "minAge=0",
      "status=ended",
      "totalVolumes=6",
    ]);
  });
});

describe("canSuggest", () => {
  it("excludes the ISBN, the cover and the public rating", () => {
    expect(canSuggest("books", gapDefs("books", ["no_isbn", "no_cover"]))).toBe(false);
    expect(canSuggest("series", gapDefs("series", ["no_cover", "no_community_score"]))).toBe(false);
    expect(canSuggest("books", gapDefs("books", ["no_isbn", "no_language"]))).toBe(true);
  });
});

describe("suggestions just before the write", () => {
  it("only keeps the fields that are still empty", () => {
    const current = {
      authors: [],
      genres: ["Drame"],
      description: null,
      publishers: ["Kana"],
      start_year: 1981,
      min_age: 0,
      total_volumes: null,
      status: "",
    } as unknown as SeriesMetadataDto;
    const draft = seriesSuggestionDraft(full);
    expect(seriesSuggestionFor(current, draft)).toEqual({
      ...EMPTY_SERIES_DRAFT,
      description: draft.description,
      authors: draft.authors,
      status: "ended",
      totalVolumes: "6",
    });
  });

  it("counts the legacy author of a book as an author", () => {
    const current = { authors: [], author: "Otomo", volume: 0 } as unknown as BookDetailsDto;
    const draft = bookSuggestionDraft({ id: "b1", authors: ["X"], volume: 3 });
    expect(isDraftEmpty(bookSuggestionFor(current, draft))).toBe(true);
  });
});
